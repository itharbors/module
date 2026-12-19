import { ModuleData } from './module-data.js';
import type {
    ModuleContainerOptions,
    ModuleContext,
    TData,
    TDisposer,
    TMethod,
    TModule,
    TModuleLifeCycleKeys,
    TModuleStatus,
    TStash,
    TStatusListener,
} from './types.js';

interface StatusListenerEntry {
    readonly fn: TStatusListener;
}

/**
 * Single-module runtime container managing the 7-state lifecycle FSM,
 * isolated `ModuleContext`, LIFO scoped disposers, and guarded method execution.
 */
export class ModuleContainer<
    Data extends TData = {},
    Stash extends TStash = {},
    Method extends TMethod = {},
> {
    private readonly _module: TModule<Data, Stash, Method>;
    private readonly _allowExecuteWhenNotRunning: boolean;
    private readonly _lifecycleTimeoutMs: number | undefined;
    private readonly _context: ModuleContext<Data, Stash>;

    private _status: TModuleStatus = 'idle';
    private _data: ModuleData<Data>;
    private _stash: Stash;

    private _unloadDisposers: TDisposer[] = [];
    private _unregisterDisposers: TDisposer[] = [];
    private _statusListeners: StatusListenerEntry[] = [];

    constructor(
        module: TModule<Data, Stash, Method>,
        options?: ModuleContainerOptions
    ) {
        if (options?.lifecycleTimeoutMs !== undefined) {
            if (
                !Number.isInteger(options.lifecycleTimeoutMs) ||
                options.lifecycleTimeoutMs <= 0
            ) {
                throw new RangeError(
                    `Invalid lifecycleTimeoutMs: expected a positive integer, got ${String(options.lifecycleTimeoutMs)}`
                );
            }
        }

        this._module = module;
        this._allowExecuteWhenNotRunning = Boolean(
            options?.allowExecuteWhenNotRunning
        );
        this._lifecycleTimeoutMs = options?.lifecycleTimeoutMs;

        this._data = new ModuleData<Data>(this._createInitialData());
        this._stash = this._createInitialStash();
        this._context = this._createContext();
    }

    public get status(): TModuleStatus {
        return this._status;
    }

    public get data(): ModuleData<Data> {
        return this._data;
    }

    public get stash(): Stash {
        return this._stash;
    }

    /**
     * Drive a single lifecycle transition with synchronous transition locking,
     * forward atomic rollback (`register` / `load`), and reverse forced teardown (`unload` / `unregister`).
     */
    public async run(name: TModuleLifeCycleKeys): Promise<void> {
        switch (name) {
            case 'register': {
                if (this._status !== 'idle') {
                    this._throwInvalidTransition(name);
                }
                this._setStatus('registering');

                const errors: unknown[] = [];
                try {
                    await this._executeHook('register');
                } catch (err) {
                    errors.push(err);
                }

                if (errors.length > 0) {
                    await this._drainDisposers(this._unregisterDisposers, errors);
                    this._setStatus('idle');
                    this._throwLifecycleErrors('register', errors);
                }

                this._setStatus('registered');
                return;
            }

            case 'load': {
                if (this._status !== 'registered') {
                    this._throwInvalidTransition(name);
                }
                this._setStatus('loading');

                const errors: unknown[] = [];
                try {
                    await this._executeHook('load');
                } catch (err) {
                    errors.push(err);
                }

                if (errors.length > 0) {
                    await this._drainDisposers(this._unloadDisposers, errors);
                    this._setStatus('registered');
                    this._throwLifecycleErrors('load', errors);
                }

                this._setStatus('running');
                return;
            }

            case 'unload': {
                if (this._status !== 'running') {
                    this._throwInvalidTransition(name);
                }
                this._setStatus('unloading');

                const errors: unknown[] = [];
                try {
                    await this._executeHook('unload');
                } catch (err) {
                    errors.push(err);
                } finally {
                    await this._drainDisposers(this._unloadDisposers, errors);
                    this._setStatus('registered');
                }

                if (errors.length > 0) {
                    this._throwLifecycleErrors('unload', errors);
                }
                return;
            }

            case 'unregister': {
                if (this._status !== 'registered') {
                    this._throwInvalidTransition(name);
                }
                this._setStatus('unregistering');

                const errors: unknown[] = [];
                try {
                    await this._executeHook('unregister');
                } catch (err) {
                    errors.push(err);
                } finally {
                    await this._drainDisposers(this._unloadDisposers, errors);
                    await this._drainDisposers(this._unregisterDisposers, errors);
                    this._data.clearListeners();
                    try {
                        this._data = new ModuleData<Data>(this._createInitialData());
                    } catch (err) {
                        errors.push(err);
                    }
                    try {
                        this._stash = this._createInitialStash();
                    } catch (err) {
                        errors.push(err);
                    }
                    this._setStatus('idle');
                }

                if (errors.length > 0) {
                    this._throwLifecycleErrors('unregister', errors);
                }
                return;
            }

            default:
                this._throwInvalidTransition(name);
        }
    }

    /**
     * Execute an exposed module method bound to the isolated `ModuleContext`.
     */
    public async execute<K extends keyof Method>(
        name: K,
        ...args: Parameters<Method[K]>
    ): Promise<Awaited<ReturnType<Method[K]>>> {
        if (this._allowExecuteWhenNotRunning) {
            if (this._status !== 'running' && this._status !== 'registered') {
                throw new Error(
                    `Cannot execute method "${String(name)}" while module status is "${this._status}" (expected "registered" or "running")`
                );
            }
        } else if (this._status !== 'running') {
            throw new Error(
                `Cannot execute method "${String(name)}" while module status is "${this._status}" (expected "running")`
            );
        }

        const methods = this._module.method;
        const fn =
            methods && Object.prototype.hasOwnProperty.call(methods, name)
                ? methods[name]
                : undefined;

        if (typeof fn !== 'function') {
            throw new Error(`Method "${String(name)}" is not defined on module`);
        }

        return await fn.call(this._context, ...args);
    }

    /**
     * Subscribe to container lifecycle status transitions `(nextStatus, prevStatus)`.
     * Host-level status listeners persist across `unregister` cycles.
     */
    public onStatusChange(listener: TStatusListener): () => void {
        const entry: StatusListenerEntry = { fn: listener };
        this._statusListeners.push(entry);

        let disposed = false;
        return () => {
            if (disposed) {
                return;
            }
            disposed = true;
            const index = this._statusListeners.indexOf(entry);
            this._statusListeners.splice(index, 1);
        };
    }

    private _createInitialData(): Data {
        return this._module.data ? this._module.data() : ({} as Data);
    }

    private _createInitialStash(): Stash {
        return this._module.stash ? this._module.stash() : ({} as Stash);
    }

    private _createContext(): ModuleContext<Data, Stash> {
        const self = this;
        const context: ModuleContext<Data, Stash> = {
            get data(): ModuleData<Data> {
                return self._data;
            },
            get stash(): Stash {
                return self._stash;
            },
            get status(): TModuleStatus {
                return self._status;
            },
            onUnload(disposer: TDisposer): void {
                self._registerUnloadDisposer(disposer);
            },
            onUnregister(disposer: TDisposer): void {
                self._registerUnregisterDisposer(disposer);
            },
        };
        return Object.freeze(context);
    }

    private _registerUnloadDisposer(disposer: TDisposer): void {
        if (this._status !== 'loading' && this._status !== 'running') {
            throw new Error(
                `Cannot register onUnload disposer while module status is "${this._status}" (expected "loading" or "running")`
            );
        }
        if (typeof disposer !== 'function') {
            throw new TypeError('Disposer must be a function');
        }
        this._unloadDisposers.push(disposer);
    }

    private _registerUnregisterDisposer(disposer: TDisposer): void {
        if (
            this._status !== 'registering' &&
            this._status !== 'registered' &&
            this._status !== 'loading' &&
            this._status !== 'running'
        ) {
            throw new Error(
                `Cannot register onUnregister disposer while module status is "${this._status}" (expected "registering", "registered", "loading", or "running")`
            );
        }
        if (typeof disposer !== 'function') {
            throw new TypeError('Disposer must be a function');
        }
        this._unregisterDisposers.push(disposer);
    }

    private async _executeHook(name: TModuleLifeCycleKeys): Promise<void> {
        const hook = this._module[name];
        if (!hook) {
            return;
        }

        const timeoutMs = this._lifecycleTimeoutMs;
        if (timeoutMs === undefined) {
            await hook.call(this._context);
            return;
        }

        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
            const result = hook.call(this._context);
            await Promise.race([
                Promise.resolve(result),
                new Promise<never>((_, reject) => {
                    timer = setTimeout(() => {
                        reject(
                            new Error(
                                `Lifecycle "${name}" timed out after ${timeoutMs}ms`
                            )
                        );
                    }, timeoutMs);
                }),
            ]);
        } finally {
            if (timer !== undefined) {
                clearTimeout(timer);
            }
        }
    }

    private async _drainDisposers(
        stack: TDisposer[],
        errors: unknown[]
    ): Promise<void> {
        while (stack.length > 0) {
            const disposer = stack.pop()!;
            try {
                await disposer();
            } catch (err) {
                errors.push(err);
            }
        }
    }

    private _setStatus(nextStatus: TModuleStatus): void {
        const prevStatus = this._status;
        this._status = nextStatus;

        if (this._statusListeners.length > 0) {
            const snapshot = [...this._statusListeners];
            for (const entry of snapshot) {
                entry.fn(nextStatus, prevStatus);
            }
        }
    }

    private _throwInvalidTransition(name: unknown): never {
        throw new Error(
            `Invalid lifecycle transition: cannot run "${String(name)}" while module status is "${this._status}"`
        );
    }

    private _throwLifecycleErrors(
        name: TModuleLifeCycleKeys,
        errors: unknown[]
    ): never {
        if (errors.length === 1) {
            throw errors[0];
        }
        throw new AggregateError(
            errors,
            `Lifecycle "${name}" failed with ${errors.length} errors`
        );
    }
}

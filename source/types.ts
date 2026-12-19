import type { ModuleData } from './module-data.js';

export type TData = Record<string, unknown>;
export type TStash = Record<string, unknown>;
export type TMethod = Record<string, (...args: any[]) => any>;

export type TModuleLifeCycleKeys = 'register' | 'load' | 'unload' | 'unregister';

/**
 * Module container lifecycle states (3 steady states + 4 transitional states).
 */
export type TModuleStatus =
    | 'idle'
    | 'registering'
    | 'registered'
    | 'loading'
    | 'running'
    | 'unloading'
    | 'unregistering';

export type TStatusListener = (
    status: TModuleStatus,
    prevStatus: TModuleStatus
) => void;

export interface ModuleContainerOptions {
    /**
     * Whether to allow calling execute() when module status is "registered" (in addition to "running").
     * Defaults to false.
     */
    allowExecuteWhenNotRunning?: boolean;

    /**
     * Maximum timeout in milliseconds (positive integer) for a single lifecycle hook execution.
     * Defaults to undefined (no timeout limit).
     */
    lifecycleTimeoutMs?: number;
}

export type TDisposer = () => void | Promise<void>;

export type DataChange<
    Data extends TData,
    K extends keyof Data = keyof Data,
> = {
    readonly key: K;
    readonly value: Data[K];
    readonly legacy: Data[K];
};

/**
 * Isolated execution context bound to `this` inside lifecycle hooks and module methods.
 * Intentionally does not reference `Method` to prevent circular `ThisType` inference collapse.
 */
export interface ModuleContext<
    Data extends TData = {},
    Stash extends TStash = {},
> {
    readonly data: ModuleData<Data>;
    readonly stash: Stash;
    readonly status: TModuleStatus;
    onUnload(disposer: TDisposer): void;
    onUnregister(disposer: TDisposer): void;
}

export type TModuleLifeCycle = {
    register?: () => void | Promise<void>;
    load?: () => void | Promise<void>;
    unload?: () => void | Promise<void>;
    unregister?: () => void | Promise<void>;
};

export type TModule<
    Data extends TData = {},
    Stash extends TStash = {},
    Method extends TMethod = {},
> = TModuleLifeCycle & {
    data?: () => Data;
    stash?: () => Stash;
    method?: Method;
} & ThisType<ModuleContext<Data, Stash>>;

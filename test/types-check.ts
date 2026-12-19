import {
    generateModule as pkgGenerateModule,
    ModuleContainer as PkgModuleContainer,
    ModuleData as PkgModuleData,
    type TModule as PkgTModule,
    type TModuleStatus as PkgTModuleStatus,
} from '@itharbors/module';
import {
    generateModule,
    ModuleContainer,
    ModuleData,
    type TModule,
    type ModuleContext,
    type ModuleContainerOptions,
    type TModuleStatus,
    type TModuleLifeCycle,
    type TModuleLifeCycleKeys,
    type DataChange,
    type TDisposer,
    type TStatusListener,
    type TData,
    type TStash,
    type TMethod,
} from '../source/index.js';

type Expect<T extends true> = T;
type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B
    ? 1
    : 2
    ? true
    : false;

// 1. Verify all 12 public types are exported and structurally accurate
type _CheckStatus = Expect<
    Equal<
        TModuleStatus,
        | 'idle'
        | 'registering'
        | 'registered'
        | 'loading'
        | 'running'
        | 'unloading'
        | 'unregistering'
    >
>;
type _CheckLifecycleKeys = Expect<
    Equal<TModuleLifeCycleKeys, 'register' | 'load' | 'unload' | 'unregister'>
>;

// @ts-expect-error legacy typo 'pendding' must no longer be assignable to TModuleStatus
const _badStatus: TModuleStatus = 'pendding';

const _opts: ModuleContainerOptions = {
    allowExecuteWhenNotRunning: true,
    lifecycleTimeoutMs: 1000,
};
const _disposer: TDisposer = async () => {};
const _statusListener: TStatusListener = (next, prev) => {
    const _n: TModuleStatus = next;
    const _p: TModuleStatus = prev;
    void _n;
    void _p;
};
const _lc: TModuleLifeCycle = {
    async register() {},
    load() {},
};
void _badStatus;
void _opts;
void _disposer;
void _statusListener;
void _lc;

// Helper types verification
type _VerifyBaseAliases = [
    TData,
    TStash,
    TMethod,
    ModuleContext,
    TModule,
    PkgTModule,
    Expect<Equal<PkgTModuleStatus, TModuleStatus>>,
];
void pkgGenerateModule;
void PkgModuleContainer;
void PkgModuleData;
export type { _VerifyBaseAliases };

// 2. Zero-annotation end-to-end type inference on generateModule()
const counterModule = generateModule({
    data: () => ({
        count: 10,
        label: 'items',
    }),
    stash: () => ({
        cache: new Map<string, number>(),
        active: false,
    }),
    register() {
        type _ThisStatus = Expect<Equal<typeof this.status, TModuleStatus>>;
        this.stash.cache.set('boot', 1);
        this.onUnregister(() => {
            this.stash.cache.clear();
        });
    },
    async load() {
        const c = this.data.get('count');
        type _CountIsNumber = Expect<Equal<typeof c, number>>;

        const unsub = this.data.addListener('count', (next, prev) => {
            type _NextNum = Expect<Equal<typeof next, number>>;
            type _PrevNum = Expect<Equal<typeof prev, number>>;
        });
        this.onUnload(unsub);

        // @ts-expect-error unknown key on data
        this.data.get('unknown');
        // @ts-expect-error mismatched value type on data.set
        this.data.set('count', 'invalid');
        // @ts-expect-error mismatched value type on data.patch
        this.data.patch({ count: 'invalid' });
        // @ts-expect-error unknown property on stash
        void this.stash.nonExistent;
    },
    method: {
        syncDouble() {
            return this.data.get('count') * 2;
        },
        async increment(step: number, tag?: string) {
            const next = this.data.get('count') + step;
            this.data.patch({ count: next, label: tag ?? 'items' });
            return next;
        },
    },
});

async function verifyContainerInference() {
    // Symmetrical container properties
    type _ContainerType = Expect<
        Equal<
            typeof counterModule,
            ModuleContainer<
                { count: number; label: string },
                { cache: Map<string, number>; active: boolean },
                {
                    syncDouble(): number;
                    increment(step: number, tag?: string): Promise<number>;
                }
            >
        >
    >;

    const syncRes = counterModule.execute('syncDouble');
    type _SyncWrappedInPromise = Expect<Equal<typeof syncRes, Promise<number>>>;

    const asyncRes = counterModule.execute('increment', 5, 'clicks');
    // Must unwrap inner Promise via Awaited<ReturnType<...>>, NOT Promise<Promise<number>>
    type _AsyncUnwrapped = Expect<Equal<typeof asyncRes, Promise<number>>>;

    const snap = counterModule.data.getSnapshot();
    type _SnapReadonly = Expect<
        Equal<typeof snap, Readonly<{ count: number; label: string }>>
    >;

    // @ts-expect-error snapshot must be readonly
    snap.count = 42;

    counterModule.data.subscribe((changes) => {
        type _ChangesType = Expect<
            Equal<
                typeof changes,
                ReadonlyArray<DataChange<{ count: number; label: string }>>
            >
        >;
    });

    // @ts-expect-error invalid method name
    await counterModule.execute('notDefined');
    // @ts-expect-error wrong argument type
    await counterModule.execute('increment', 'wrong-type');
    // @ts-expect-error missing required argument
    await counterModule.execute('increment');
    // @ts-expect-error invalid lifecycle hook name
    await counterModule.run('bootstrap');
    // @ts-expect-error deprecated execture alias must not exist in v1.0
    await counterModule.execture('syncDouble');

    // @ts-expect-error container.status must be readonly
    counterModule.status = 'running';
    // @ts-expect-error container.data must be readonly
    counterModule.data = new ModuleData({ count: 0, label: '' });
    // @ts-expect-error container.stash must be readonly
    counterModule.stash = { cache: new Map(), active: true };

    await syncRes;
    await asyncRes;
}

// 3. Progressive optionality: omitting data, stash, or method
const lifecycleOnlyModule = generateModule({
    load() {
        type _EmptyStash = Expect<Equal<typeof this.stash, {}>>;
    },
});

async function verifyOptionalOmissions() {
    // @ts-expect-error execute must be disallowed at compile time when `method` is omitted (keyof {} === never)
    await lifecycleOnlyModule.execute('anything');

    // @ts-expect-error data.get must be disallowed when `data` is omitted (keyof {} === never)
    lifecycleOnlyModule.data.get('anything');
}

// 4. Direct `new ModuleContainer(def, options)` zero-annotation inference
const directContainer = new ModuleContainer(
    {
        data: () => ({ flag: true }),
        stash: () => ({ id: 'direct' }),
        method: {
            toggle() {
                const next = !this.data.get('flag');
                this.data.set('flag', next);
                return `${this.stash.id}:${String(next)}`;
            },
        },
    },
    { allowExecuteWhenNotRunning: true, lifecycleTimeoutMs: 500 }
);

type _DirectReturn = Expect<
    Equal<ReturnType<typeof directContainer.execute<'toggle'>>, Promise<string>>
>;

void verifyContainerInference;
void verifyOptionalOmissions;
void directContainer;

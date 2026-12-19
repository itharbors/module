# 05. 类型系统与公共 API 契约规范

> **文档角色**：`@itharbors/module`（`[当前基线 v1.0.0]`）所有对外导出 API、TypeScript 类型签名、`ThisType` 上下文推导机制以及 `v0.2.x → v1.0.0` 迁移对照的唯一权威参考手册。

---

## 1. `[当前基线 v1.0.0]` 公共导出清单（Public Surface）

包入口 [`source/index.ts`](../source/index.ts)（对应双格式编译产物 `dist/esm/`、`dist/cjs/` 及顶层合并类型声明 `type.d.ts`）对外显式导出 **3 个运行时符号** 与 **12 个核心 TypeScript 类型**（依据 [ADR-0008](./adr/0008-single-module-boundary-and-dual-package.md)）：

### 1.1 运行时值导出（Values）

| 导出符号 | 类别 | 定义位置 | 说明 |
| :--- | :--- | :--- | :--- |
| `generateModule` | 函数 | [`source/index.ts`](../source/index.ts) | 创建并返回 `ModuleContainer` 实例的推荐工厂函数（支持全自动泛型推导） |
| `ModuleContainer` | 类 | [`source/module.ts`](../source/module.ts) | 单模块 7 状态运行时容器类 |
| `ModuleData` | 类 | [`source/module-data.ts`](../source/module-data.ts) | 原子化键值响应式状态容器类（亦可独立实例化使用） |

### 1.2 核心类型导出（Types）

| 导出类型 | 说明 |
| :--- | :--- |
| `TModule<Data, Stash, Method>` | 聚合模块定义对象契约（`data`、`stash`、`method` 及四阶段生命周期钩子均可选） |
| `ModuleContext<Data, Stash>` | 注入到生命周期钩子与 `method` 内部的纯净只读 `this` 上下文接口 |
| `ModuleContainerOptions` | 容器可选配置项（`allowExecuteWhenNotRunning`、`lifecycleTimeoutMs`） |
| `TModuleStatus` | 7 状态联合类型（`'idle' \| 'registering' \| 'registered' \| 'loading' \| 'running' \| 'unloading' \| 'unregistering'`） |
| `TModuleLifeCycle` | 四阶段可选生命周期钩子映射类型 |
| `TModuleLifeCycleKeys` | 生命周期钩子名称联合类型（`'register' \| 'load' \| 'unload' \| 'unregister'`） |
| `DataChange<Data, K>` | `ModuleData.subscribe` 接收的单字段变更记录 `{ readonly key, readonly value, readonly legacy }` |
| `TDisposer` | 作用域清理函数类型 `() => void \| Promise<void>` |
| `TStatusListener` | 容器状态跃迁监听回调 `(status: TModuleStatus, prevStatus: TModuleStatus) => void` |
| `TData` / `TStash` / `TMethod` | `data`、`stash` 与 `method` 的基础泛型约束类型 |

---

## 2. `[当前基线 v1.0.0]` 权威类型与 API 签名规范

### 2.1 模块定义与上下文类型（`source/types.ts`）

```ts
export type TData = Record<string, unknown>;
export type TStash = Record<string, unknown>;
export type TMethod = Record<string, (...args: any[]) => any>;

export type TModuleLifeCycleKeys = 'register' | 'load' | 'unload' | 'unregister';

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

export type TDisposer = () => void | Promise<void>;

export type DataChange<
    Data extends TData,
    K extends keyof Data = keyof Data,
> = {
    readonly key: K;
    readonly value: Data[K];
    readonly legacy: Data[K];
};

export interface ModuleContainerOptions {
    /**
     * 是否允许在已注册稳态（registered）下调用 execute()，默认 false（仅允许 running 态）
     */
    allowExecuteWhenNotRunning?: boolean;

    /**
     * 单次生命周期钩子最大超时毫秒数（必须为正整数）；默认 undefined 表示不限时
     */
    lifecycleTimeoutMs?: number;
}

/**
 * 注入到生命周期钩子与业务方法中的纯净冻结执行上下文 (this)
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
```

#### `ThisType` 自动推导设计要点（依据 [ADR-0005](./adr/0005-isolated-context-and-stash-factory.md)）
1. **零手写泛型全链路推导**：`Data`、`Stash`、`Method` 三个泛型全部由对象字面量的 `data()`、`stash()` 返回值及 `method` 属性自动推导，调用 `generateModule({...})` 无需显式书写尖括号泛型。
2. **渐进式可选约束**：未声明 `method` 时 `Method` 默认推导为 `{}`（`keyof Method` 为 `never`），在编译期直接阻止对该容器误调 `execute()`。
3. **规避自引用推导坍塌**：`ModuleContext<Data, Stash>` 刻意不反向引用 `Method` 泛型，避免 TypeScript 对象字面量因 `this` 与方法返回类型循环依赖而退化为 `any`。模块内部跨方法复用的私有逻辑应提取为普通词法作用域函数，`method` 专注承载对外公开命令。
4. **禁止使用箭头函数定义钩子或方法**：钩子与 `method` 成员必须使用普通函数声明（如 `load() {}`），不可使用箭头函数（`load: () => {}`），否则无法绑定容器动态注入的 `ModuleContext`。

---

### 2.2 工厂函数与容器类（`generateModule` & `ModuleContainer`）

```ts
export declare function generateModule<
    Data extends TData = {},
    Stash extends TStash = {},
    Method extends TMethod = {},
>(
    module: TModule<Data, Stash, Method>,
    options?: ModuleContainerOptions
): ModuleContainer<Data, Stash, Method>;

export declare class ModuleContainer<
    Data extends TData = {},
    Stash extends TStash = {},
    Method extends TMethod = {},
> {
    constructor(
        module: TModule<Data, Stash, Method>,
        options?: ModuleContainerOptions
    );
    readonly status: TModuleStatus;
    readonly data: ModuleData<Data>;
    readonly stash: Stash;
    run(name: TModuleLifeCycleKeys): Promise<void>;
    execute<K extends keyof Method>(
        name: K,
        ...args: Parameters<Method[K]>
    ): Promise<Awaited<ReturnType<Method[K]>>>;
    onStatusChange(listener: TStatusListener): () => void;
}
```

- **行为规范引用**：
  - `run()` 状态转换矩阵、异常回滚/强退语义与 `lifecycleTimeoutMs` 超时规则见 [03-lifecycle-state-machine.md §2](./03-lifecycle-state-machine.md#2-当前基线-v100-7-状态互斥状态机与异常安全契约)。
  - `execute()` 运行态守卫与自有方法校验规则见 [03-lifecycle-state-machine.md §2.6](./03-lifecycle-state-machine.md#26-execute-运行态守卫契约)。

---

### 2.3 响应式数据容器类（`ModuleData<Data>`）

```ts
export declare class ModuleData<Data extends TData = {}> {
    constructor(data: Data);
    get<K extends keyof Data>(key: K): Data[K];
    set<K extends keyof Data>(key: K, value: Data[K]): void;
    patch(partial: Partial<Data>): void;
    touch<K extends keyof Data>(key: K): void;
    getSnapshot(): Readonly<Data>;
    addListener<K extends keyof Data>(
        key: K,
        handle: (value: Data[K], legacy: Data[K]) => void
    ): () => void;
    removeListener<K extends keyof Data>(
        key: K,
        handle: (value: Data[K], legacy: Data[K]) => void
    ): void;
    subscribe(
        listener: (changes: ReadonlyArray<DataChange<Data>>) => void
    ): () => void;
    clearListeners<K extends keyof Data>(key?: K): void;
}
```

- **行为规范引用**：各方法详细原子语义见 [04-reactive-data-and-stash.md §2](./04-reactive-data-and-stash.md#2-当前基线-v100-moduledata-行为契约)。

---

### 2.4 标准端到端用法示例

```ts
import { generateModule } from '@itharbors/module';

export const counterModule = generateModule({
    data: () => ({ count: 10 }),
    stash: () => ({
        cache: new Map<string, number>(),
    }),
    load() {
        this.stash.cache.set('bootedAt', Date.now());
        this.onUnload(
            this.data.addListener('count', (next, prev) => {
                console.log(`count: ${prev} -> ${next}`);
            })
        );
    },
    method: {
        async increment(step: number) {
            const next = this.data.get('count') + step;
            this.data.set('count', next);
            return next;
        },
    },
});

await counterModule.run('register');
await counterModule.run('load');

const total = await counterModule.execute('increment', 2); // Promise<number> -> 12

await counterModule.run('unload');
await counterModule.run('unregister');
```

---

## 3. `v0.2.x → v1.0.0` 契约演进与迁移对照表

供旧版 `v0.2.x` 模块迁移至 `v1.0.0` 规范时对照核查：

| 变更项 | `v0.2.x` 历史契约 | `v1.0.0` 当前权威契约 | 对应 ADR |
| :--- | :--- | :--- | :--- |
| **`Stash` 声明与访问** | `generateModule<MyStash>({...})`；钩子内平铺访问 `this.cache` | `generateModule({ stash: () => ({...}) })`；钩子内通过 `this.stash.cache` 访问 | [ADR-0005](./adr/0005-isolated-context-and-stash-factory.md) |
| **模块字段必填性** | `data()` 与 `method: {}` 必填 | `data`、`stash`、`method` 全部可选 | [ADR-0005](./adr/0005-isolated-context-and-stash-factory.md) |
| **状态枚举值** | `'idle' \| 'pendding' \| 'running'` | 7 状态（`'pendding'` 规范化为 `'registered'`，新增 4 个过渡态） | [ADR-0006](./adr/0006-seven-state-fsm-and-osgi-error-semantics.md) |
| **方法调度入口** | 存在拼写别名 `execture(...)`，且任意状态下均可调用 | 仅保留标准 `execute(...)`（移除 `execture`），默认仅允许在 `'running'` 态调用 | [ADR-0004](./adr/0004-unified-method-execution-and-compat.md)、[ADR-0006](./adr/0006-seven-state-fsm-and-osgi-error-semantics.md) |
| **数据监听退订** | 仅支持具名函数 `removeListener`，易在热启停时泄漏 | `addListener` 返回退订函数，配合 `this.onUnload(...)` 自动按 LIFO 回收 | [ADR-0007](./adr/0007-scoped-disposers-and-atomic-reactive-data.md) |
| **模块产物格式** | 仅 CommonJS | 纯 `tsc` 构建的 ESM + CommonJS 双格式及完整顶层类型导出 | [ADR-0008](./adr/0008-single-module-boundary-and-dual-package.md) |

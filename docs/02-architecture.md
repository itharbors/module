# 02. 总体架构设计

> **文档角色**：阐述 `@itharbors/module`（`[当前基线 v1.0.0]`）的模块分层、核心组件关系、运行时内存模型与 `ModuleContext` 上下文隔离机制，以及源码到双格式发布产物的构建架构。

---

## 1. 核心组件架构

`@itharbors/module` 的运行时内核由四个紧密协作的层次组成：

1. **工厂与公共门面层（Factory & Public Surface）**：[`source/index.ts`](../source/index.ts) 提供 `generateModule` 工厂函数，并完整重导出 `ModuleContainer`、`ModuleData` 及全部 12 个核心 TypeScript 类型。
2. **容器与生命周期调度层（Container & Lifecycle Engine）**：[`source/module.ts`](../source/module.ts) 实现 `ModuleContainer`，负责持有模块定义、驱动 7 状态互斥状态机（`run`）、管理超时熔断与 LIFO 作用域清理栈、构建冻结的只读代理上下文 `ModuleContext`，并在运行态守卫下调度业务方法（`execute`）及派发状态变更订阅（`onStatusChange`）。
3. **原子化响应式数据存储层（Reactive State Store）**：[`source/module-data.ts`](../source/module-data.ts) 实现独立的 `ModuleData` 类，负责字段存取、`Object.is` 比对、两阶段批量更新（`patch`）、惰性冻结快照缓存（`getSnapshot`）以及字段级与事务级事件派发，完全解耦于生命周期逻辑。
4. **静态类型契约层（Type Contracts）**：[`source/types.ts`](../source/types.ts) 定义生命周期、可选模块结构与 `ThisType<ModuleContext<Data, Stash>>` 上下文合成，编译后完全擦除，零运行时开销。

```mermaid
classDiagram
    class generateModule {
        <<function>>
        +generateModule(module: TModule, options?: ModuleContainerOptions) ModuleContainer
    }

    class TModule~Data, Stash, Method~ {
        <<interface>>
        +data?() Data
        +stash?() Stash
        +method?: Method
        +register?() void | Promise~void~
        +load?() void | Promise~void~
        +unload?() void | Promise~void~
        +unregister?() void | Promise~void~
    }

    class ModuleContext~Data, Stash~ {
        <<interface>>
        +readonly data: ModuleData~Data~
        +readonly stash: Stash
        +readonly status: TModuleStatus
        +onUnload(disposer: TDisposer) void
        +onUnregister(disposer: TDisposer) void
    }

    class ModuleContainer~Data, Stash, Method~ {
        +readonly status: TModuleStatus
        +readonly data: ModuleData~Data~
        +readonly stash: Stash
        +run(name: TModuleLifeCycleKeys) Promise~void~
        +execute(name: K, ...args) Promise~Awaited~
        +onStatusChange(listener: TStatusListener) Function
    }

    class ModuleData~Data~ {
        +get(key: K) Data[K]
        +set(key: K, value: Data[K]) void
        +patch(partial: Partial~Data~) void
        +touch(key: K) void
        +getSnapshot() Readonly~Data~
        +addListener(key: K, handle: Function) Function
        +removeListener(key: K, handle: Function) void
        +subscribe(listener: Function) Function
        +clearListeners(key?: K) void
    }

    generateModule ..> ModuleContainer : 实例化并返回
    ModuleContainer *-- TModule : 持有定义
    ModuleContainer *-- ModuleContext : 构建冻结上下文 (绑定为 this)
    ModuleContainer *-- ModuleData : 管理与重置 (data)
    ModuleContext --> ModuleData : 只读代理 this.data
```

---

## 2. `[当前基线 v1.0.0]` `ModuleContext` 隔离模型与宿主可观测门面

依据 [ADR-0005](./adr/0005-isolated-context-and-stash-factory.md) ~ [ADR-0008](./adr/0008-single-module-boundary-and-dual-package.md)，`ModuleContainer` 不向用户的 `stash` 对象混入任何系统属性，而是通过独立冻结的代理上下文 `ModuleContext` 作为所有生命周期钩子与 `method` 函数的 `this` 绑定目标，并与容器外部的公开只读访问器形成内外对称结构：

1. **初始构建（`idle`）**：容器调用 `module.data?.()`（缺省 `{}`）创建 `ModuleData` 实例，调用 `module.stash?.()`（缺省 `{}`）创建纯净 `stash` 对象。
2. **冻结代理上下文（`ModuleContext`）**：通过 getter 动态代理容器当前的 `data`、`stash` 与 `status`（确保 `unregister` 重建实例后上下文引用始终最新），并挂载受状态窗口保护的 `onUnload` 与 `onUnregister` 注册器，最后使用 `Object.freeze` 冻结该上下文对象以防止意外篡改。
3. **动态 `this` 注入**：在 `run(hook)` 与 `execute(methodName, ...args)` 中，统一通过 `.call(this._context, ...)` 执行模块函数。

```mermaid
flowchart TD
    subgraph Host["宿主环境 (Host)"]
        Container["ModuleContainer 实例\nreadonly status / data / stash\nrun() / execute() / onStatusChange()"]
    end

    subgraph Ctx["纯净冻结上下文 (ModuleContext === 钩子与方法内 this)"]
        CtxStatus["readonly status\n(动态代理容器 7 状态)"]
        CtxData["readonly data"]
        CtxStash["readonly stash"]
        CtxDisposers["作用域清理注册器\nonUnload(fn) / onUnregister(fn)"]
    end

    subgraph Stores["状态与暂存存储层"]
        MData["ModuleData 实例\n_data + _snapshot (冻结缓存)\n字段级 & 事务级监听器"]
        RawStash["纯净 Stash 对象 (stash?.() 生成)\n零系统注入属性，unregister 时重建"]
        Stacks["LIFO 清理栈\n_unloadDisposers[] / _unregisterDisposers[]"]
    end

    Container -->|"对外只读暴露"| MData
    Container -->|"对外只读暴露"| RawStash
    Container -->|"内部持有并绑定 this"| Ctx
    CtxData -->|"动态指向"| MData
    CtxStash -->|"动态指向"| RawStash
    CtxDisposers -->|"推入"| Stacks
```

---

## 3. 典型全生命周期交互时序

以下时序图展示了宿主创建模块、监听状态变化、驱动生命周期、在 `load` 作用域内登记自动退订、执行方法触发响应式通知，直至卸载与注销重置的完整控制流：

```mermaid
sequenceDiagram
    actor Host as 宿主 (Host)
    participant MC as ModuleContainer
    participant Ctx as ModuleContext (this)
    participant Hooks as TModule (Hooks & Methods)
    participant MD as ModuleData
    actor Watcher as 状态监听器

    Host->>MC: generateModule(moduleDef)
    MC->>Hooks: data?.() & stash?.()
    MC->>MD: new ModuleData(initialData)
    Note over MC: status = 'idle'
    Host->>MC: onStatusChange(statusLogger)

    Host->>MC: await run('register')
    Note over MC: status = 'registering' -> notify onStatusChange
    MC->>Hooks: register.call(Ctx)
    Note over MC: status = 'registered' -> notify onStatusChange

    Host->>MC: await run('load')
    Note over MC: status = 'loading' -> notify onStatusChange
    MC->>Hooks: load.call(Ctx)
    Hooks->>MD: unlisten = this.data.addListener('count', watcher)
    Hooks->>Ctx: this.onUnload(unlisten)
    Note over MC: status = 'running' -> notify onStatusChange

    Host->>MC: await execute('increment', 2)
    MC->>Hooks: method.increment.call(Ctx, 2)
    Hooks->>MD: this.data.set('count', 12)
    MD->>Watcher: watcher(12, 10) & global subscribe(changes)
    MC-->>Host: resolve(12)

    Host->>MC: await run('unload')
    Note over MC: status = 'unloading'
    MC->>Hooks: unload?.call(Ctx)
    MC->>Ctx: finally 按 LIFO 执行并清空 onUnload 栈 (自动调用 unlisten)
    Note over MC: status = 'registered'

    Host->>MC: await run('unregister')
    Note over MC: status = 'unregistering'
    MC->>Hooks: unregister?.call(Ctx)
    MC->>MD: finally 执行 onUnregister 栈 -> clearListeners() -> 重建 data?.() & stash?.()
    Note over MC: status = 'idle'
```

---

## 4. 源码目录与双格式分发架构

### 4.1 仓库目录职责

```text
module/
├── docs/                   # 唯一设计源（架构规范、API 契约、路线图与 ADR）
├── source/                 # TypeScript 核心源码
│   ├── index.ts            # 包顶层导出入口（3 个运行时符号 + 12 个核心类型）
│   ├── module.ts           # ModuleContainer、7 状态机、ModuleContext 与作用域清理实现
│   ├── module-data.ts      # ModuleData 原子化键值响应式容器与冻结快照实现
│   └── types.ts            # 全局类型契约与 ThisType 上下文合成
├── test/                   # 基于 Node.js 原生 node:test 的验收测试与 TS 类型校验套件
├── dist/                   # [构建生成] 纯 tsc 双格式输出目录
│   ├── esm/                # ES Modules 产物 + package.json ({"type":"module"})
│   └── cjs/                # CommonJS 产物 + package.json ({"type":"commonjs"})
└── type.d.ts               # [构建生成] dts-bundle-generator 合并后的单文件类型声明束
```

### 4.2 `[当前基线 v1.0.0]` 纯 `tsc` 双格式构建与发布流水线

依据 [ADR-0001](./adr/0001-zero-dependency-minimal-core.md) 与 [ADR-0008](./adr/0008-single-module-boundary-and-dual-package.md)，构建链路保持 **0 运行时依赖、0 第三方打包器依赖**：

1. **双格式编译（`npm run build`）**：
   - 使用 `tsconfig.esm.json` 与 `tsconfig.cjs.json` 分别输出 `dist/esm/` 与 `dist/cjs/`，并写入子目录级 `{"type": "module"}` / `{"type": "commonjs"}` 标识以原生兼容 Node.js `NodeNext` 模块解析；
   - 使用 `dts-bundle-generator` 生成顶层合并类型束 `type.d.ts`（开启严格类型自检）。
2. **双维度验证与 100% 覆盖率门禁（`npm test` / `npm run test:coverage`）**：
   - 编译期静态类型验证（`tsc -p tsconfig.test.json --noEmit`）：覆盖全自动泛型推导与 `@ts-expect-error` 非法调用拦截测试；
   - 运行期双格式全矩阵测试与覆盖率硬门禁（基于 Node.js 22/24 原生 `node --test` 内置覆盖率引擎，0 第三方依赖）：同时针对 `dist/esm/*` 与 `dist/cjs/*` 执行完整能力矩阵验收，并强制开启 `--test-coverage-lines=100 --test-coverage-branches=100 --test-coverage-functions=100`（行/分支/函数 **100% 覆盖率门禁**）。
3. **发布契约（[`package.json`](../package.json)）**：
   - 配置标准 `"exports"` 条件映射（`import` / `require` / `types`）；
   - 通过显式 `"files"` 白名单严格限定仅发布 `dist/`、`type.d.ts`、`LICENSE` 及 `README*.md`，从源头隔离 `docs/`、`source/` 与 `test/`。

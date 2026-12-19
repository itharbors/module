# 01. 项目定位、设计原则与术语表

> **文档角色**：定义 `@itharbors/module` 的存在背景、核心设计哲学、职责边界（做什么 / 不做什么）以及全局统一术语（Glossary）。

---

## 1. 背景与核心定位

在插件化应用、Web 工作台（例如 `itharbors/harbors` 体系下的服务端插件与客户端面板）或模块化 Node.js 运行时中，每个功能单元往往同时具备以下四类诉求：

1. **受控的启停生命周期**：模块何时初始化资源、何时挂载生效、何时休眠释放临时资源、何时彻底销毁，必须遵循严格顺序。
2. **可观测的内部状态**：模块需要维护自身业务数据，并在数据变化时通知视图层或内部监听器。
3. **非响应式的运行时句柄暂存**：诸如 `Map` 缓存、WebSocket/数据库连接句柄、定时器 ID、DOM 节点引用等对象不需要响应式追踪，但必须在生命周期钩子与业务方法之间安全共享。
4. **受控的对外交互界面**：宿主环境（Host）不应随意篡改模块内部私有变量，而应通过统一、可追踪的入口调用模块暴露的方法。

**`@itharbors/module` 的定位**：一个**零运行时依赖（Zero-Dependency）、环境无关（Framework-Agnostic）的 TypeScript / Node.js 轻量单模块生命周期与响应式状态容器**。它将上述四项诉求收敛为一个自包含的声明式模块对象与一个运行时容器（`ModuleContainer`）。

---

## 2. 核心设计原则

### 2.1 零运行时依赖与微内核体量（Zero Runtime Dependencies）
运行时不引入任何第三方 npm 包（详见 [ADR-0001](./adr/0001-zero-dependency-minimal-core.md)）。编译产物保持在数 KB 级别，不依赖 Node.js 专有内置模块（如 `node:events`），确保同一套模块定义既可运行在 Node.js 服务端，也可直接运行在浏览器、Web Worker 或桌面端宿主中。

### 2.2 类 Options-API 的声明式高内聚（Declarative Cohesion）
借鉴前端开发者熟悉的 Options-API 组织方式，将一个模块的 `data()`（初始状态）、`register/load/unload/unregister`（生命周期钩子）与 `method`（对外业务方法）聚合在同一配置对象中，并通过 TypeScript `ThisType` 实现模块内部的上下文自洽。

### 2.3 确定性的显式状态机（Deterministic Explicit Lifecycle）
模块状态不依赖隐式副作用推断，而是通过显式的 `container.run(hook)` 驱动有限状态机流转。任何跳步、逆序或非法状态下的生命周期调用都会被容器立即拦截并抛出异常（详见 [03-lifecycle-state-machine.md](./03-lifecycle-state-machine.md) 及 [ADR-0002](./adr/0002-two-tier-symmetric-lifecycle.md)）。

### 2.4 响应式状态与命令式句柄显式分离（Data vs. Stash Separation）
严格区分“需要被订阅的数据（`ModuleData`）”与“仅在运行期共享的命令式实例/缓存（`Stash`）”，避免深层 Proxy 自动劫持带来的性能黑盒、第三方实例兼容性问题（如原生 `Map`、Socket、DOM 元素被代理后报错）以及意外触发的监听风暴（详见 [04-reactive-data-and-stash.md](./04-reactive-data-and-stash.md) 及 [ADR-0003](./adr/0003-separate-reactive-data-and-stash.md)）。

### 2.5 统一调用边界（Unified Execution Boundary）
外部调用者通过 `container.execute(methodName, ...args)` 与模块交互，而非直接持有散落的函数引用。这种收敛设计保证了调用时的 `this` 上下文始终绑定到容器的 `stash`，并为状态守卫、日志追踪、跨进程 RPC 转发预留统一切面（详见 [ADR-0004](./adr/0004-unified-method-execution-and-compat.md)）。

---

## 3. 职责边界（Scope & Non-Goals）

明确“不做什么”与“做什么”同等重要。任何新需求进入本仓库前，需先对照下表检验边界：

| 维度 | 核心职责内（In-Scope） | 明确排除在核心容器外（Out-of-Scope / Non-Goals） |
| :--- | :--- | :--- |
| **生命周期** | 单模块四阶段 7 状态互斥状态机、可选生命周期超时控制（`lifecycleTimeoutMs`）、LIFO 作用域自动清理（`onUnload`/`onUnregister`）、状态变更订阅（`onStatusChange`） | 操作系统进程信号捕获（如 `SIGTERM`）、特定 Web 框架路由守卫 |
| **状态管理** | 顶层字段显式读写（`get`/`set`）、批量原子更新（`patch`）、引用稳定冻结快照（`getSnapshot`）、原地变更通知（`touch`）、字段级与事务级订阅 | 基于 `Proxy` 的深层嵌套自动响应式劫持、时间旅行调试、持久化存储驱动 |
| **实例与调用** | 基于纯对象配置（全可选 `data`/`stash`/`method`）与命名空间隔离 `ModuleContext` 的上下文合成、`execute` 运行态守卫 | 基于 `reflect-metadata` 或装饰器的重型类 IoC 容器、Koa 式洋葱圈方法拦截中间件 |
| **视图与环境** | 纯 ECMAScript 标准运行时兼容（Node.js & Browser 通用，ESM + CJS 双格式） | 直接绑定 React Hooks、Vue Reactivity 或任何特定 UI 框架运行时 |
| **多模块关系** | **严格聚焦单模块原子容器原语**（通过 `status` / `onStatusChange` / `data` 支撑上层宿主自由编排，详见 [ADR-0008](./adr/0008-single-module-boundary-and-dual-package.md)） | 多模块依赖图拓扑编排器（`ModuleRegistry`）、动态模块联邦加载器（Module Federation） |

---

## 4. 全局标准术语表（Glossary）

仓库文档、代码注释、Issue 与 PR 讨论中统一使用以下标准术语：

| 标准术语 | 英文 / 代码对应 | 权威定义（`[当前基线 v1.0.0]`） |
| :--- | :--- | :--- |
| **模块定义** | Module Definition (`TModule`) | 用户传入 `generateModule` 或 `new ModuleContainer` 的纯配置对象，包含全可选的 `data()`、`stash()`、`method` 及四个生命周期钩子。 |
| **模块容器** | Module Container (`ModuleContainer`) | 包装模块定义的运行时实例，对外暴露只读的 `status`、`data`、`stash` 访问器，以及 `run()`、`execute()`、`onStatusChange()` 接口。 |
| **模块执行上下文** | Module Context (`ModuleContext`) | 注入到生命周期钩子与 `method` 内部的纯净只读冻结 `this` 对象，显式隔离 `this.data`、`this.stash`、`this.status`、`this.onUnload` 与 `this.onUnregister`。 |
| **生命周期钩子** | Lifecycle Hook (`TModuleLifeCycleKeys`) | 模块定义中的四个阶段函数：`register`、`load`、`unload`、`unregister`，由宿主通过 `container.run()` 驱动。 |
| **容器状态** | Container Status (`TModuleStatus`) | 容器在状态机中所处的阶段，由 3 个稳态（`idle`/`registered`/`running`）与 4 个过渡态（`registering`/`loading`/`unloading`/`unregistering`）组成。 |
| **响应式数据** | Reactive Data (`ModuleData`) | 由 `module.data?.()` 初始化的键值状态管理器，支持 `get`/`set`/`patch`/`touch`/`getSnapshot` 以及字段级（`addListener`）与事务级（`subscribe`）订阅。 |
| **暂存区** | Stash (`this.stash` / `container.stash`) | 由 `module.stash?.()` 初始化的普通非响应式对象实例，用于存放 `Map` 缓存、Timer、连接句柄等命令式实例，在 `unregister` 时自动重建重置。 |
| **作用域清理器** | Scoped Disposer (`onUnload` / `onUnregister`) | 在特定生命周期窗口内登记的清理回调栈，在阶段退出或启动失败回滚时按 LIFO 逆序自动执行。 |
| **业务方法集** | Module Methods (`module.method`) | 模块定义在 `method` 字段下的对外公开操作集，外部通过 `container.execute()` 在 `running` 态下统一调度。 |
| **强制变更通知** | Touch (`this.data.touch(key)`) | 在不改变字段引用（如原地修改数组或子对象属性）的前提下，使快照失效并主动触发指定字段与全局监听器的通知机制。 |

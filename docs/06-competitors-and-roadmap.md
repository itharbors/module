# 06. 生态竞品对比、历史缺陷闭环台账与后续演进展望

> **文档角色**：记录 `@itharbors/module` 在 TypeScript / Node.js 生态中的横向定位对比、`v0.2.2 → v1.0.0` 架构升级已闭环的技术债台账，以及 `v1.x+` 的长期边界展望。

---

## 1. 生态同类竞品调研与横向对比

`@itharbors/module` 位于 **插件生命周期状态机**、**轻量响应式状态容器** 与 **Options-API 式内聚模块封装** 的交汇处。业界主流相近方案可分为以下四类：

### 1.1 代表性方案概览

| 方案分类 | 代表项目 | 核心机制 | 运行时依赖与体量 | 主要应用场景 |
| :--- | :--- | :--- | :--- | :--- |
| **本仓库** | **`@itharbors/module` (`v1.0.0`)** | 单模块 7 状态互斥状态机 + LIFO 作用域自动清理 + 原子化响应式 `ModuleData` + 隔离 `Stash` + `execute` 守卫入口 | **0 依赖** / 极轻量双格式 | 插件化宿主、工作台面板模块、前后端同构功能单元 |
| **微前端 / 插件引导引擎** | **`single-spa`**<br>**`avvio`** (Fastify) | 严谨有限状态机（`bootstrap`→`mount`→`unmount`→`unload`）、过渡锁、超时熔断与拓扑逆序停机 | 极轻量 (0~少量依赖) | 微前端子应用生命周期编排、Node.js 异步插件树启动与优雅关闭 |
| **生命周期钩子调度器** | **`hookable`** (UnJS)<br>**`tapable`** (Webpack) | 专注于同步/异步钩子（串行、并行、熔断）的注册与派发，不接管模块内部状态 | **0 依赖** / 极小 | 构建工具、CLI 内核、Web 框架扩展点（如 Nuxt / Vite / Webpack） |
| **无框架轻量状态容器** | **`zustand/vanilla`**<br>**`nanostores`** | 极致 TypeScript 自动类型推导、不可变或原子化响应式状态订阅、中间件生态 | **0 依赖** / < 1~2KB | 跨框架共享状态与 Action 封装（无内置生命周期状态机） |
| **IoC 容器与作用域资源系统** | **`Awilix`** / **`InversifyJS`**<br>**`Effect` (`Layer`/`Scope`)** | 依赖注入（DI）、多模块依赖拓扑解析、资源 Acquire/Release 严格作用域回收 | 中~重（数十至数百 KB） | 大型服务端应用、复杂多层依赖系统 |

### 1.2 核心能力矩阵（`v1.0.0` 基线对标）

| 对比维度 | `@itharbors/module` (`v1.0.0`) | `single-spa` / `avvio` | `zustand/vanilla` / `nanostores` | `Awilix` / `Effect Layer` |
| :--- | :---: | :---: | :---: | :---: |
| **单对象内聚声明体验** | **极强**（全可选 `data` / `stash` / `method` + 钩子） | 中（仅生命周期导出） | 中（仅 state + actions） | 弱（偏 Class / 函数式管道） |
| **响应式数据 vs 句柄分离** | **极强**（`this.data` vs `this.stash` 命名空间隔离） | 无内置状态层 | 弱（通常需用户自行区分） | 无内置响应式状态层 |
| **生命周期状态机完备度** | **强**（7 状态互斥、OSGi 异常安全、超时熔断、`onStatusChange`） | **极强** | 无 | **强**（作用域初始化与销毁） |
| **TypeScript 自动类型推导** | **极强**（零手写泛型、零断言全链路推导） | 中~强 | **极强** | **极强** |
| **重复挂载资源防泄漏** | **极强**（`onUnload` / `onUnregister` LIFO 自动清理 + `unregister` 重建） | 中~强 | **强**（返回 `unsubscribe`） | **极强**（`Scope` 自动释放） |
| **多模块依赖编排** | 刻意留白（坚守单模块原子原语，由上层宿主编排） | **强**（`avvio` 图谱加载） | 弱 | **极强** |

### 1.3 差异化护城河结论

`@itharbors/module` 严守**单模块原子原语**边界，不膨胀为重型 IoC 框架或深层 Proxy 状态库：
- 比 `zustand` / `nanostores` **多一层工业级 7 状态插件生命周期状态机、LIFO 作用域副作用回收与非响应式句柄暂存区（`Stash`）**；
- 比 `single-spa` / `avvio` / `hookable` **多一层开箱即用的原子化模块响应式状态管理（含 `useSyncExternalStore` 兼容快照）与受运行态守卫保护的方法调度收口（`execute`）**；
- 保持 **0 运行时依赖、0 打包器黑盒、ESM + CJS 双格式跨环境（Browser / Node.js / Worker）100% 兼容**。

---

## 2. `v0.2.2 → v1.0.0` 历史缺陷闭环台账（Resolved Issues Register）

`v0.2.2` 审计阶段识别的全部 10 项架构与工程缺陷已在 `v1.0.0`（`WP-1` ~ `WP-3`）中 100% 闭环并由自动化测试覆盖：

| 编号 | 原严重度 | 所属模块 | 历史问题描述（`v0.2.2`） | 权威解决规范章节 | 当前状态 |
| :--- | :---: | :--- | :--- | :--- | :---: |
| **ISS-01** | 高 | 类型系统 | `generateModule<C>` 仅接收单一泛型参数，导致 `data` 与 `method` 类型退化为 `any` | [05-type-system-and-api-spec.md §2.1](./05-type-system-and-api-spec.md#21-模块定义与上下文类型sourcetypests)、[ADR-0005](./adr/0005-isolated-context-and-stash-factory.md) | **已闭环 (`v1.0.0`)** |
| **ISS-02** | 中 | 类型系统 | `_data` 泛型错位、构造内依赖 `@ts-ignore`、`execute` 返回值未包裹 `Awaited<...>` | [02-architecture.md §2](./02-architecture.md#2-当前基线-v100-modulecontext-隔离模型与宿主可观测门面)、[05-type-system-and-api-spec.md §2.2](./05-type-system-and-api-spec.md#22-工厂函数与容器类generatemodule--modulecontainer) | **已闭环 (`v1.0.0`)** |
| **ISS-03** | 中 | 类型系统 | `TModuleLifeCycle` 钩子未声明 `Promise<void>`；存在 `.ts` 扩展名导入 | [05-type-system-and-api-spec.md §2.1](./05-type-system-and-api-spec.md#21-模块定义与上下文类型sourcetypests) | **已闭环 (`v1.0.0`)** |
| **ISS-04** | 高 | 状态机 | `run()` 在 `await` 完成后才更新状态，缺少过渡互斥锁导致并发重入竞态 | [03-lifecycle-state-machine.md §2.3](./03-lifecycle-state-machine.md#23-并发互斥与完整状态转换矩阵)、[ADR-0006](./adr/0006-seven-state-fsm-and-osgi-error-semantics.md) | **已闭环 (`v1.0.0`)** |
| **ISS-05** | 高 | 响应式数据 | `ModuleData._emit` 直接遍历原数组，回调内退订导致 `splice` 跳项 | [04-reactive-data-and-stash.md §2.5](./04-reactive-data-and-stash.md#25-订阅幂等退订与派发快照安全)、[ADR-0007](./adr/0007-scoped-disposers-and-atomic-reactive-data.md) | **已闭环 (`v1.0.0`)** |
| **ISS-06** | 中 | 响应式数据 | `addListener` 无退订返回值、热启停易泄漏匿名监听器；`===` 未处理 `NaN` | [04-reactive-data-and-stash.md §2 & §3](./04-reactive-data-and-stash.md#3-当前基线-v100-生命周期作用域自动清理onunload--onunregister) | **已闭环 (`v1.0.0`)** |
| **ISS-07** | 中 | 方法调度 | `execute(name)` 未校验自有函数存在性，也无 `running` 运行态守卫 | [03-lifecycle-state-machine.md §2.6](./03-lifecycle-state-machine.md#26-execute-运行态守卫契约) | **已闭环 (`v1.0.0`)** |
| **ISS-08** | 低 | 状态机命名 | `'pendding'` 拼写错误；异常报错文案缺乏状态上下文；遗留 `execture` 别名 | [03-lifecycle-state-machine.md §2.1 & §2.3](./03-lifecycle-state-machine.md#21-状态集合tmodulestatus) | **已闭环 (`v1.0.0`)** |
| **ISS-09** | 中 | 构建与发布 | 仅输出 CommonJS 产物，缺少 ESM 双格式构建及 `package.json` `"exports"` / `"files"` | [02-architecture.md §4.2](./02-architecture.md#42-当前基线-v100-纯-tsc-双格式构建与发布流水线)、[ADR-0008](./adr/0008-single-module-boundary-and-dual-package.md) | **已闭环 (`v1.0.0`)** |
| **ISS-10** | 中 | 测试覆盖率 | 缺少非法状态转换、并发、回滚/强退、超时、快照引用恒等与 TS 编译期类型测试 | [02-architecture.md §4.2](./02-architecture.md#42-当前基线-v100-纯-tsc-双格式构建与发布流水线) | **已闭环 (`v1.0.0`)** |

---

## 3. `v1.0.0` 实施里程碑归档与后续演进展望（`[演进规划 / Proposed]`）

### 3.1 已完成里程碑（`v1.0.0`）
- **WP-1（已完成）**：核心类型契约重构与原子化 `ModuleData`（`Object.is`、`patch`、`getSnapshot`、`subscribe`、快照退订安全）。
- **WP-2（已完成）**：7 状态 `ModuleContainer`、冻结 `ModuleContext`、OSGi 正向回滚/逆向强退、LIFO `onUnload`/`onUnregister`、`execute` 守卫、`lifecycleTimeoutMs` 与 `onStatusChange`。
- **WP-3（已完成）**：纯 `tsc` ESM/CJS 双格式分发、`type.d.ts` 严格校验及全量静态类型 + 运行时边界验收测试套件。

### 3.2 未来可选生态演进方向（非核心包膨胀项）
在坚守 [ADR-0001](./adr/0001-zero-dependency-minimal-core.md) 与 [ADR-0008](./adr/0008-single-module-boundary-and-dual-package.md) 单模块微内核边界的前提下，未来若生态上层产生共性诉求，建议以**独立周边包**（而非膨胀 `@itharbors/module` 内核）形式探索：
1. **上层多模块编排独立包（如 `@itharbors/module-registry`）**：基于 `ModuleContainer` 的 `run()` 与 `onStatusChange()` 原语，提供依赖图拓扑排序启动、按需懒激活（Lazy Activation）与逆序优雅停机。
2. **框架薄适配层（如 React / Vue Hooks 辅助包）**：基于 `container.data.subscribe` + `container.data.getSnapshot()` 与 `container.onStatusChange`，提供数十行级别的 `useModuleData(container)` / `useModuleStatus(container)` 视图绑定语法糖。

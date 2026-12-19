# ADR-0007: 引入 LIFO 作用域自动清理器（`onUnload` / `onUnregister`）与原子化 `ModuleData` 批量/快照契约

- **状态**：Accepted（已于 `v1.0.0` 落地实现）
- **日期**：2026-12-19
- **关联规范**：[03-lifecycle-state-machine.md](../03-lifecycle-state-machine.md)、[04-reactive-data-and-stash.md](../04-reactive-data-and-stash.md)、[05-type-system-and-api-spec.md](../05-type-system-and-api-spec.md)

## 背景与问题上下文（Context）

在插件与面板反复经历 `load` → `unload` → `load` 热启停循环时，`v0.2.2` 基线存在两类显著的工程痛点：

1. **匿名订阅与外部副作用泄漏（`ISS-06`）**：`ModuleData.addListener` 不返回退订函数，且容器缺乏生命周期作用域绑定的回收机制。若在 `unload` 时粗暴清空 `ModuleData` 上的全部监听器，又会误杀外部宿主 UI 或 `register` 阶段绑定的长期监听器，同时无法覆盖定时器（`setInterval`）、`AbortController`、DOM 事件等非 `ModuleData` 副作用。
2. **派发跳项、撕裂读取与快照引用不稳定（`ISS-05`）**：
   - `_emit` 直接遍历原数组，回调内调用 `removeListener` 会导致数组 `splice` 左移跳过后续监听器；
   - 连续调用多次 `set` 更新关联字段时，中间态监听器会读到“半新半旧”的撕裂状态；
   - 对接现代视图层（如 `useSyncExternalStore`）时，若快照每次返回新对象引用会引发无限重渲染循环，若每次 `patch` 触发多次全局回调则会引发冗余重绘。

## 备选方案评估（Considered Options）

1. **生命周期副作用回收方式**：
   - *方案 A（隐式清空 `ModuleData` 监听器）*：实现简单，但会误删宿主外部监听器，且不支持回收定时器/连接句柄。
   - *方案 B（在 `ModuleContext` 上提供显式 `onUnload(fn)` 与 `onUnregister(fn)` 作用域清理栈 — 对标 VS Code `subscriptions` / Vue `onScopeDispose` / `Effect Scope`）*：配合 `addListener` 返回的退订函数，`this.onUnload(this.data.addListener(...))` 一行即可闭环，且能统一管理定时器、事件与 Socket，绝不误伤外部监听器。
2. **全局订阅与快照机制**：
   - *方案 1*：每次 `getSnapshot()` 现算浅拷贝，`subscribe` 按单字段逐次触发。存在 `useSyncExternalStore` 死循环与批量更新多次重绘缺陷。
   - *方案 2*：`getSnapshot()` 采用“写时失效 + 惰性 `Object.freeze` 浅拷贝缓存”；`patch` 先完成全部字段原子写入再通知，`subscribe` 按**每次原子事务**聚合触发一次。

## 最终决策（Decision）

采纳 **方案 B + 方案 2**，确立以下核心规范：

1. **`ModuleData` 订阅安全与原子扩展**：
   - 使用 `Object.is(legacy, value)` 进行相等性短路判断；
   - `_emit` 派发前对监听队列做浅拷贝快照（`[...list]`）；
   - `addListener(key, fn)` 与 `subscribe(fn)` 均返回幂等的 `() => void` 退订函数；
   - 新增 `patch(partial)`：先原子提交所有实际变更字段并使快照失效，再逐个触发对应字段的 `addListener`，最后触发**一次**全局 `subscribe(changes)`；
   - 新增 `getSnapshot()`：返回惰性缓存的 `Object.freeze({ ...this._data })`，无变更时严格保持引用恒等（`Object.is` 为 `true`）；
   - 新增 `clearListeners(key?)`：支持按字段或全量清空监听器。
2. **`this.onUnload` / `this.onUnregister` 作用域回收契约**：
   - **状态窗口校验**：`onUnload` 仅允许在 `'loading' | 'running'` 状态调用；`onUnregister` 仅允许在 `'registering' | 'registered' | 'loading' | 'running'` 状态调用，其余状态调用立即抛错以防误用。
   - **钩子优先 + LIFO 逆序回收**：在 `run('unload')`（或 `run('unregister')`）中，先执行用户显式定义的 `unload()`（或 `unregister()`）钩子，随后在 `finally` 中按**后进先出（LIFO）**顺序依次 `await` 清理函数并清空队列；正向钩子（`load` / `register`）中途抛错回滚时同样自动触发对应清理栈。
   - **异常不中断与聚合抛出**：单个清理函数抛错绝不阻断后续清理函数执行；若钩子与清理链共产生多个异常，统一封装为标准 `AggregateError` 抛出（仅单个异常则原样抛出）。

## 影响与权衡（Consequences）

- **正向收益**：统一了内部数据监听与外部系统资源（Timer / Socket / DOM）的防泄漏模型；原生满足 React `useSyncExternalStore` 引用恒等要求；批量状态更新无中间撕裂态。
- **代价与约束**：`getSnapshot()` 返回的是顶层浅冻结对象，模块数据的顶层字段应遵循不可变更新或配合 `touch(key)` 显式通知。

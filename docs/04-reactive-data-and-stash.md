# 04. 响应式数据（`ModuleData`）与暂存区（`Stash`）规范

> **文档角色**：定义模块内部（`[当前基线 v1.0.0]`）两类状态载体——原子化响应式数据容器 `ModuleData`、非响应式暂存区 `Stash` 以及生命周期作用域自动清理器（`onUnload` / `onUnregister`）的行为契约。

---

## 1. 双层状态模型职责矩阵

模块运行期的内部状态被严格拆分为两层，并通过命名空间隔离的 `ModuleContext`（`this`）与 `ModuleContainer` 对外只读访问器对称暴露（决策背景详见 [ADR-0003](./adr/0003-separate-reactive-data-and-stash.md) 与 [ADR-0005](./adr/0005-isolated-context-and-stash-factory.md)）：

| 对比维度 | 响应式数据（`this.data` / `container.data`） | 暂存区（`this.stash` / `container.stash`） |
| :--- | :--- | :--- |
| **设计目的** | 承载需要对外或对内广播变更的业务状态 | 承载不需要变更追踪的运行时实例、缓存与底层句柄 |
| **典型存放内容** | 计数器、开关标志、配置项、当前选中项 ID、业务状态枚举 | `Map` / `Set` 缓存、Timer 句柄、Socket/DB 连接、DOM 引用 |
| **初始化与重置** | 由可选 `data?.()` 工厂返回初始对象；`unregister` 时自动重建 | 由可选 `stash?.()` 工厂返回初始对象；`unregister` 时自动重建 |
| **读写方式** | 显式 API：`get` / `set` / `patch` / `touch` / `getSnapshot` | 原生对象属性读写：`this.stash.cache.set('k', v)` |
| **变更通知** | 支持字段级精确订阅（`addListener`）与事务级全局订阅（`subscribe`） | 无任何 `Proxy` 劫持或事件通知，零额外开销、零内部槽兼容陷阱 |
| **命名空间隔离** | 独立 `ModuleData` 实例 | 纯净用户对象（不混入任何系统保留字段） |

---

## 2. `[当前基线 v1.0.0]` `ModuleData` 行为契约

对应实现代码：[`source/module-data.ts`](../source/module-data.ts)（架构决议依据：[ADR-0007](./adr/0007-scoped-disposers-and-atomic-reactive-data.md)）。

### 2.1 读取与单字段写入（`get` / `set`）
1. **`get(key)`**：返回 `this._data[key]` 的当前值。
2. **`set(key, value)`**：
   - 读取旧值 `const legacy = this._data[key]`；
   - **`Object.is` 相等性短路**：若 `Object.is(legacy, value)` 为 `true`，**立即返回**（不写入、不使快照失效、不触发任何监听器；正确处理 `NaN` 幂等与 `+0`/`-0` 区分）；
   - 更新 `this._data[key] = value`，使快照缓存 `this._snapshot = null` 失效；
   - 同步触发 `key` 字段的 `addListener` 快照队列，随后触发一次全局 `subscribe` 快照队列（传入 `[{ key, value, legacy }]`）。

### 2.2 批量原子更新（`patch`）
`patch(partial: Partial<Data>): void` 采用**两阶段原子提交**，彻底消除多字段更新时的中间撕裂态：
1. **变更筛选**：仅遍历 `partial` 自身的自有属性（`Object.prototype.hasOwnProperty`），收集所有 `!Object.is(this._data[k], partial[k])` 的实际变更项；若无任何字段发生实际变更，立即短路返回。
2. **阶段一（原子状态写入）**：一次性将所有变更项写入 `this._data`，并将 `this._snapshot` 置为 `null`。
3. **阶段二（统一事件通知）**：
   - 按变更字段顺序，依次同步触发各变更键对应的 `addListener` 快照队列；
   - 最后**仅触发一次**全局 `subscribe` 快照队列，传入本次批次全部变更项的只读冻结数组 `ReadonlyArray<DataChange<Data>>`。
   - 任何监听器在回调内调用 `get()` 或 `getSnapshot()` 时，读取到的均是整批字段全部提交后的一致状态。

### 2.3 原地变更强制通知（`touch`）
当某字段的值为引用类型（如 `Array` 或嵌套 `Object`）且业务在原地修改了其内部内容而引用未变时，调用 `touch(key)`：
1. 使快照缓存 `this._snapshot = null` 失效（确保下次 `getSnapshot()` 生成新快照引用）；
2. 以当前值 `current = this.get(key)` 同时作为新值与旧值，同步触发 `key` 的 `addListener(current, current)` 以及全局 `subscribe([{ key, value: current, legacy: current }])`。

### 2.4 引用稳定的只读快照（`getSnapshot`）
`getSnapshot(): Readonly<Data>` 采用**“写时失效 + 读时惰性构建 `Object.freeze({ ...this._data })`”**机制：
- 只要期间未发生有效 `set`、`patch` 或 `touch`，连续多次调用 `getSnapshot()` **严格返回同一冻结对象引用**（`Object.is(s1, s2) === true`），原生满足 React `useSyncExternalStore` 等外部状态同步协议对快照引用恒等的要求，避免无限重渲染死循环。
- 返回对象经过 `Object.freeze` 浅冻结，防止外部调用方意外篡改内部 `_data`。

### 2.5 订阅、幂等退订与派发快照安全
1. **字段级订阅 `addListener(key, handle): () => void`**：
   - 注册单个字段的变更监听器，回调签名为 `(value: Data[K], legacy: Data[K]) => void`；
   - 返回**绑定唯一注册槽位的幂等退订函数**（重复调用该退订函数安全无副作用，即使同一 `handle` 函数引用被注册了多次，也仅精准移除该次注册对应的槽位）；
   - 同时保留 `removeListener(key, handle)` 按函数引用移除首个匹配项。
2. **事务级全局订阅 `subscribe(listener): () => void`**：
   - 每次有效 `set`、`patch` 或 `touch` 事务触发一次，回调接收冻结的变更集 `ReadonlyArray<DataChange<Data>>`（亦支持直接传入无参回调 `() => void`），返回幂等退订函数。
3. **派发期快照隔离**：
   - 所有事件派发前均对当前监听器列表创建浅拷贝快照（`[...list]`）后再遍历；
   - 监听器在回调执行期间调用退订或 `removeListener` 绝不会导致原数组 `splice` 跳项，期间新注册的监听器不参与当次派发。
4. **监听器清理 `clearListeners(key?)`**：
   - 传入 `key` 时仅清空指定字段的 `addListener` 队列；不传参数时清空全部字段监听器与全局 `subscribe` 队列。

---

## 3. `[当前基线 v1.0.0]` 生命周期作用域自动清理（`onUnload` & `onUnregister`）

为彻底根除热启停循环中的匿名监听器、定时器与连接句柄泄漏，同时绝不误删外部宿主在 `container.data` 上绑定的长期监听器，`ModuleContext`（`this`）提供两级作用域清理栈（详见 [ADR-0007](./adr/0007-scoped-disposers-and-atomic-reactive-data.md)）：

| 上下文方法 | 允许调用的状态窗口 | 自动执行时机 | 非法窗口调用行为 |
| :--- | :--- | :--- | :--- |
| `this.onUnload(disposer)` | `'loading'` \| `'running'` | ① `run('unload')` 中 `unload()` 钩子执行完毕后；<br>② `run('load')` 抛错/超时回滚前； | 立即同步抛出状态窗口错误（防止误写在 `register` 或 `unload` 中） |
| `this.onUnregister(disposer)` | `'registering'` \| `'registered'` \| `'loading'` \| `'running'` | ① `run('unregister')` 中 `unregister()` 钩子执行完毕后；<br>② `run('register')` 抛错/超时回滚前； | 立即同步抛出状态窗口错误 |

### 清理栈执行契约
1. **显式钩子优先，托管清理殿后**：执行 `run('unload')`（或 `run('unregister')`）时，先运行模块显式定义的 `unload()`（或 `unregister()`）钩子，随后在 `finally` 中执行并清空对应的清理栈。
2. **LIFO（后进先出）逆序释放**：按登记的相反顺序依次 `await disposer()`，契合资源依赖拓扑。
3. **异常隔离与 `AggregateError` 聚合**：任一 `disposer` 抛出异常不会阻断后续 `disposer` 执行。阶段结束时若共捕获 1 个异常则原样抛出；若捕获 ≥ 2 个异常（含钩子异常与清理栈异常），统一封装为标准 `AggregateError` 抛出。

---

## 4. `[当前基线 v1.0.0]` `Stash` 隔离与跨周期重建契约

1. **纯净命名空间**：模块内部通过 `this.stash.<prop>` 读写非响应式暂存属性，外部通过 `container.stash` 访问，不再向 `stash` 对象混入 `.data` 属性（用户可以自由在 `stash()` 中定义任何属性名而无系统保留字冲突）。
2. **保活与重建边界**：
   - `load` ↔ `unload` 循环期间保留同一个 `this.stash` 对象引用；
   - `unregister` 完成回到 `'idle'` 时，在 `onUnregister` 清理栈执行完毕后，容器重新调用 `module.stash?.()`（未定义则 `{}`）生成全新暂存对象，确保下一轮 `register` 零脏引用残留。

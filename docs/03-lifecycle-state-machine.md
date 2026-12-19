# 03. 生命周期状态机规范

> **文档角色**：作为 `ModuleContainer`（`[当前基线 v1.0.0]`）生命周期状态定义、7 状态互斥转换规则、OSGi 式异常安全语义、超时熔断与状态订阅的唯一权威规范。

---

## 1. 设计意图：为什么采用双层对称生命周期

不同于简单的 `init / destroy` 二元模型，`@itharbors/module` 设计了**双层对称的四阶段钩子**（详见 [ADR-0002](./adr/0002-two-tier-symmetric-lifecycle.md) 与 [ADR-0006](./adr/0006-seven-state-fsm-and-osgi-error-semantics.md)）：

- **外层（注册层）：`register` ↔ `unregister`**
  - 代表模块在宿主中的**冷初始化与彻底注销**（例如：注册插件能力、分配基础结构，注销时彻底销毁并重建初始上下文）。
- **内层（激活层）：`load` ↔ `unload`**
  - 代表模块的**热激活与休眠卸载**（例如：打开面板视图、建立实时订阅/定时器，休眠时通过 `onUnload` 自动回收活跃资源但保留已注册期的内存上下文）。
  - 模块在完成一次 `register` 后，可以在不重新 `register` 的前提下，**多次循环执行 `load` → `unload` → `load`**。

---

## 2. `[当前基线 v1.0.0]` 7 状态互斥状态机与异常安全契约

对应实现代码：[`source/types.ts`](../source/types.ts) 与 [`source/module.ts`](../source/module.ts)。

### 2.1 状态集合（`TModuleStatus`）

采用 **3 个稳态 + 4 个异步过渡态** 的 7 状态模型：

| 状态字面量 | 类型 | 阶段含义 |
| :--- | :---: | :--- |
| `'idle'` | 稳态 | 未注册初始态，或已完成 `unregister` 彻底注销并全量重置后的状态 |
| `'registering'` | 过渡态 | 正在异步执行 `register` 钩子 |
| `'registered'` | 稳态 | 已完成注册待命，或已从运行态完成 `unload` 休眠退回待命 |
| `'loading'` | 过渡态 | 正在异步执行 `load` 钩子 |
| `'running'` | 稳态 | 模块处于活跃运行态（默认唯一允许调用 `execute()` 的状态） |
| `'unloading'` | 过渡态 | 正在异步执行 `unload` 钩子与 `onUnload` 作用域资源回收 |
| `'unregistering'` | 过渡态 | 正在异步执行 `unregister` 钩子、`onUnregister` 回收与全量状态重置 |

### 2.2 状态机流转图（正向回滚、逆向强退）

```mermaid
stateDiagram-v2
    direction LR
    [*] --> idle : generateModule()

    idle --> registering : run('register')
    registering --> registered : resolve
    registering --> idle : reject (回滚至 idle + 回收半注册资源)

    registered --> loading : run('load')
    loading --> running : resolve
    loading --> registered : reject (回滚至 registered + 回收半加载资源)

    running --> unloading : run('unload')
    unloading --> registered : resolve 或 reject (强制完成清理落地 registered，异常照抛)

    registered --> unregistering : run('unregister')
    unregistering --> idle : resolve 或 reject (强制重置 data/stash 落地 idle，异常照抛)
```

### 2.3 并发互斥与完整状态转换矩阵

- **同步过渡加锁**：调用 `run(name)` 时，容器在启动异步钩子**之前**同步检查前置稳态并立即将 `this.status` 切换为对应过渡态（同步触发 `onStatusChange`）。
- **严格并发拒绝**：当 `status` 处于任意 4 个过渡态（`registering` / `loading` / `unloading` / `unregistering`）或非法稳态时，任何 `run()` 调用均立即返回 Rejected Promise，错误文案格式严格固定为：
  ```text
  Error: Invalid lifecycle transition: cannot run "${name}" while module status is "${status}"
  ```
- **钩子缺省容错**：四个生命周期钩子在 `TModule` 中均为可选属性（`?`）。未定义对应钩子函数时，只要前置稳态合法，容器依然经历“进入过渡态 → 执行作用域清理/重置（若有）→ 进入目标稳态”的完整流转与 `onStatusChange` 通知。

| 当前 `status` \ 调用 `run(name)` | `'register'` | `'load'` | `'unload'` | `'unregister'` |
| :--- | :--- | :--- | :--- | :--- |
| **`'idle'`** | → `'registering'`<br>成功: **`'registered'`**<br>失败: 回滚 **`'idle'`** | 拒绝（抛错） | 拒绝（抛错） | 拒绝（抛错） |
| **`'registered'`** | 拒绝（抛错） | → `'loading'`<br>成功: **`'running'`**<br>失败: 回滚 **`'registered'`** | 拒绝（抛错） | → `'unregistering'`<br>成功/失败均落地: **`'idle'`** |
| **`'running'`** | 拒绝（抛错） | 拒绝（抛错） | → `'unloading'`<br>成功/失败均落地: **`'registered'`** | 拒绝（抛错） |
| **任意过渡态** | 拒绝（抛错） | 拒绝（抛错） | 拒绝（抛错） | 拒绝（抛错） |

### 2.4 异常处理契约：正向回滚、逆向强退

1. **正向启动阶段（`register` / `load`）—— 原子回滚**：
   - 若钩子抛出同步异常、返回 Rejected Promise 或触发超时，说明模块未能完成初始化前置条件，绝不进入目标稳态。容器按 LIFO 逆序执行该次启动期间已登记的作用域清理栈，自动将状态回滚至上一稳态（`idle` 或 `registered`），并将异常（若清理过程亦抛错则为 `AggregateError`）向上抛出，允许宿主修复后重试。
2. **逆向拆卸阶段（`unload` / `unregister`）—— 强制退役落地（防僵尸模块）**：
   - 对标 OSGi 与 `Effect Scope`，若模块代码在 `unload()` 或 `unregister()` 中抛出异常或超时，容器在 `finally` 块中**依然强制执行完容器侧托管的所有 LIFO 清理逻辑（`unregister` 还包含清空数据监听器及重建 `data`/`stash`），并将 `status` 推进至 `registered` 或 `idle`**，随后将异常向上抛出供宿主告警。这确保了存在缺陷的模块永远不会卡死在 `running` 态成为无法销毁的僵尸模块。

### 2.5 两层生命周期的数据保活与重置规则

| 生命周期节点 | `this.data` (`ModuleData`) | `this.stash` (`Stash`) | 监听器与托管副作用 |
| :--- | :--- | :--- | :--- |
| **`generateModule()` 构造时** | 调用 `data?.()` 初始化（缺省 `{}`） | 调用 `stash?.()` 初始化（缺省 `{}`） | 空 |
| **`load` ↔ `unload` 循环** | **保留当前状态值** | **保留当前暂存对象** | `unload` 结束时按 LIFO 自动回收 `onUnload` 栈；保留外部宿主或 `register` 期绑定的监听器 |
| **`unregister` 结束回 `idle`** | **重新调用 `data?.()` 重建全新实例** | **重新调用 `stash?.()` 重建全新实例** | 先按 LIFO 执行残余 `onUnload` 与 `onUnregister` 栈，再全量清空旧 `ModuleData` 监听器；保留容器外层 `onStatusChange` 监听器 |

### 2.6 `execute()` 运行态守卫契约

1. **默认严格守卫**：`container.execute(name, ...args)` 默认仅允许在 `container.status === 'running'` 时执行。若在非 `'running'` 状态调用，立即抛出：
   ```text
   Error: Cannot execute method "${String(name)}" while module status is "${status}" (expected "running")
   ```
2. **可选放宽开关**：当配置 `options.allowExecuteWhenNotRunning === true` 时，允许在已注册稳态（`'registered'` 或 `'running'`）下调用 `execute()`；处于 `'idle'` 及任意 4 个过渡态时依然严格禁止并抛出明确状态错误。
3. **自有方法存在性校验**：仅允许调用 `module.method` 对象自身的自有函数属性（`Object.prototype.hasOwnProperty` 且 `typeof fn === 'function'`），拒绝原型链继承属性（如 `toString`）；未定义时抛出：
   ```text
   Error: Method "${String(name)}" is not defined on module
   ```

### 2.7 生命周期超时熔断（`lifecycleTimeoutMs`）与状态订阅（`onStatusChange`）

依据 [ADR-0008](./adr/0008-single-module-boundary-and-dual-package.md)：

1. **可选生命周期超时控制（`options.lifecycleTimeoutMs?: number`）**：
   - 默认值为 `undefined`（不限时）。若传入非正整数或非有限数值（`!Number.isInteger(ms) || ms <= 0`），在容器构造时同步抛出 `RangeError`。
   - 当配置为正整数毫秒 `T` 且对应的生命周期钩子存在时，若钩子在 `T` 毫秒内未完成，立即清理内部定时器句柄，以 `Error: Lifecycle "${name}" timed out after ${T}ms` 触发 [§2.4](#24-异常处理契约正向回滚逆向强退) 规定的正向回滚或逆向强退清理流程。
2. **容器状态变更订阅（`container.onStatusChange(listener)`）**：
   - 签名：`onStatusChange(listener: (status: TModuleStatus, prevStatus: TModuleStatus) => void): () => void`。
   - 每当 `container.status` 发生实际状态跃迁（含进入过渡态与落入稳态/回滚态）时，在状态更新后同步按浅拷贝快照（`[...listeners]`）顺序通知监听器，返回绑定注册槽位的幂等退订函数。
   - `unregister` 重置模块内部数据时**不会清除**宿主在容器实例上绑定的 `onStatusChange` 监听器。

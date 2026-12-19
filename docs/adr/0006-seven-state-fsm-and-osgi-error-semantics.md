# ADR-0006: 采用 7 状态互斥状态机、OSGi 式“正向回滚/逆向强退”异常语义与运行态调用守卫

- **状态**：Accepted（已于 `v1.0.0` 落地实现）
- **日期**：2026-12-19
- **关联规范**：[03-lifecycle-state-machine.md](../03-lifecycle-state-machine.md)、[05-type-system-and-api-spec.md](../05-type-system-and-api-spec.md)
- **演进关系**：在 [ADR-0002](./0002-two-tier-symmetric-lifecycle.md) 双层四阶段钩子基础上，补齐异步过渡互斥态、异常状态去向、跨周期重置边界与 `execute` 运行态守卫

## 背景与问题上下文（Context）

在 `v0.2.2` 基线状态机（`idle` / `pendding` / `running`）中，仅存在三个稳态且在异步钩子 `await` 完成后才更新 `status`，在真实插件运行时中面临四个核心隐患：

1. **异步并发重入竞态（`ISS-04`）**：异步钩子执行期间状态未锁定，并发调用 `run('register')` 或 `run('load')` 会穿透前置检查导致钩子重复执行。
2. **清理钩子抛错导致“僵尸模块”死锁风险**：若对所有钩子一刀切采用“抛错即回滚原状态”，一旦存在缺陷的模块在 `unload()` 中抛出异常并回滚回 `running`，宿主将永远无法将其卸载或推进至 `unregister`。
3. **跨注销周期的脏状态残留**：`unregister` 退回 `idle` 后未清理残留监听器及重建初始 `data` / `stash`，二次 `register` 时会继承上一轮的残留副作用。
4. **未激活状态下的非法方法调用（`ISS-07`）**：`execute()` 未检查模块是否处于 `running` 状态，外部在模块未加载或正在卸载时调用方法极易触发空引用崩溃。

## 备选方案评估（Considered Options）

1. **过渡态并发策略**：
   - *选项 A（严格互斥抛错 — OSGi 风格）*：进入钩子即切入过渡态，过渡态期间收到任何 `run()` 调用立即抛出状态冲突异常。最纯粹、零死锁风险、不掩盖宿主乱序调度缺陷。
   - *选项 B（同向 Promise 复用 — `avvio` 风格）*：同向并发共享等待，异向抛错。
   - *选项 C（全局串行队列 — `single-spa` 风格）*：所有请求排队串行，内部复杂度高且易因慢钩子阻塞队列。
2. **生命周期异常状态处理**：
   - *选项 1（全量原子回滚）*：任何钩子抛错均退回前一稳态。缺点是 `unload` / `unregister` 报错会制造无法销毁的僵尸模块。
   - *选项 2（故障隔离态 — `single-spa` `SKIP_BECAUSE_BROKEN`）*：任何钩子抛错均进入专门的 `broken` 隔离态，需额外 API 强制重置。
   - *选项 3（正向回滚、逆向强退 — OSGi / `Effect Scope` / `avvio` 工业模式）*：正向启动（`register` / `load`）失败时回滚至上一稳态并回收半初始化托管资源；逆向拆卸（`unload` / `unregister`）失败时，在 `finally` 中强制完成容器兜底清理并落地至目标退役稳态（`registered` / `idle`），同时将原始异常向上抛出。

## 最终决策（Decision）

面向 `v1.0` 目标规范，采纳 **选项 A（7 状态严格互斥）+ 选项 3（OSGi 正向回滚/逆向强退）+ `unregister` 全量重置 + 默认 `running` 态调用守卫**：

1. **7 状态显式枚举（`TModuleStatus`）**：
   - 3 个稳态：`'idle'` | `'registered'`（替代原拼写错误的 `'pendding'`）| `'running'`；
   - 4 个过渡态：`'registering'` | `'loading'` | `'unloading'` | `'unregistering'`。
   - 非稳态期间拒绝一切并发 `run()` 调用，抛出包含当前状态与目标钩子名的可诊断错误。
2. **不对称安全异常策略（正向回滚、逆向强退）**：
   - `register` 抛错：`registering` → 回滚至 **`idle`**（并回收本阶段已登记的清理项），向上抛出原异常；
   - `load` 抛错：`loading` → 回滚至 **`registered`**（并自动执行本阶段已登记的 `unload` 清理项），向上抛出原异常；
   - `unload` 抛错：容器强制执行 `unload` 阶段托管清理项，状态推进至 **`registered`**，向上抛出原异常；
   - `unregister` 抛错：容器强制执行全部清理项、清空监听器并重置 `data()` 与 `stash()`，状态推进至 **`idle`**，向上抛出原异常。
3. **两层状态重置边界**：
   - 容器构造时初始化首份 `data()` 与 `stash()`；
   - `load` ↔ `unload` 热休眠循环保留 `data` 与 `stash` 状态；
   - `unregister` 落地至 `idle` 时全量清空监听器并重新执行 `data()` 与 `stash()` 恢复初始态。
4. **`execute()` 运行态守卫与容器对称门面**：
   - 默认仅允许在 `status === 'running'` 时执行 `execute()`（可通过 `generateModule(def, { allowExecuteWhenNotRunning: true })` 显式放宽）；
   - `ModuleContainer` 对外公开只读的 `status`、`data`、`stash` 访问器，与内部 `ModuleContext` 对称；在 `v1.0` 中移除 `execture` 废弃别名。

## 影响与权衡（Consequences）

- **正向收益**：彻底根除并发重入竞态与“卸不掉的僵尸模块”隐患；外部 UI/宿主可直接观测细粒度过渡态（如 `loading`）；多次注销与重注册具备严格的纯净隔离保证。
- **代价与约束**：宿主若需在多处并发按需唤醒同一模块，应在宿主编排层自行维护激活 Promise 共享，而不依赖底层 `run()` 隐式吞并并发请求。

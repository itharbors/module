# 架构决策记录（Architecture Decision Records, ADR）

本目录记录 `@itharbors/module` 演进过程中的关键架构与 API 设计决策，解释**“为什么选择当前方案而非其他备选方案”**，作为[唯一设计源（SSOT）](../README.md)的历史追溯支柱。

---

## 1. ADR 索引表

| 编号 | 标题 | 状态 | 日期 | 关联规范 |
| :--- | :--- | :---: | :---: | :--- |
| [ADR-0001](./0001-zero-dependency-minimal-core.md) | 坚持零运行时依赖与跨环境纯 ECMAScript 内核 | `Accepted` | 2025-04-24 | [01-overview-and-principles.md](../01-overview-and-principles.md) |
| [ADR-0002](./0002-two-tier-symmetric-lifecycle.md) | 采用 `register/unregister` 与 `load/unload` 双层对称生命周期 | `Accepted` | 2025-04-24 | [03-lifecycle-state-machine.md](../03-lifecycle-state-machine.md) |
| [ADR-0003](./0003-separate-reactive-data-and-stash.md) | 显式分离响应式数据（`ModuleData`）与非响应式暂存区（`Stash`） | `Accepted` *(平铺挂载细节由 ADR-0005 升级)* | 2025-05-24 | [04-reactive-data-and-stash.md](../04-reactive-data-and-stash.md) |
| [ADR-0004](./0004-unified-method-execution-and-compat.md) | 通过 `execute` 统一收敛方法调用并保留 `execture` 向后兼容别名 | `Accepted` *(`execture` 别名于 v1.0 移除)* | 2026-12-19 | [05-type-system-and-api-spec.md](../05-type-system-and-api-spec.md) |
| [ADR-0005](./0005-isolated-context-and-stash-factory.md) | 采用 `stash()` 工厂函数、全可选模块字段与命名空间隔离的 `ModuleContext` | `Accepted` *(Implemented in v1.0.0)* | 2026-12-19 | [02-architecture.md](../02-architecture.md)、[05-type-system-and-api-spec.md](../05-type-system-and-api-spec.md) |
| [ADR-0006](./0006-seven-state-fsm-and-osgi-error-semantics.md) | 采用 7 状态互斥状态机、OSGi 式“正向回滚/逆向强退”异常语义与运行态调用守卫 | `Accepted` *(Implemented in v1.0.0)* | 2026-12-19 | [03-lifecycle-state-machine.md](../03-lifecycle-state-machine.md)、[05-type-system-and-api-spec.md](../05-type-system-and-api-spec.md) |
| [ADR-0007](./0007-scoped-disposers-and-atomic-reactive-data.md) | 引入 LIFO 作用域自动清理器（`onUnload` / `onUnregister`）与原子化 `ModuleData` 批量/快照契约 | `Accepted` *(Implemented in v1.0.0)* | 2026-12-19 | [04-reactive-data-and-stash.md](../04-reactive-data-and-stash.md)、[05-type-system-and-api-spec.md](../05-type-system-and-api-spec.md) |
| [ADR-0008](./0008-single-module-boundary-and-dual-package.md) | 坚守单模块原子边界、补齐 `onStatusChange` 与 `lifecycleTimeoutMs` 原语并采用纯 `tsc` 双格式分发 | `Accepted` *(Implemented in v1.0.0)* | 2026-12-19 | [01-overview-and-principles.md](../01-overview-and-principles.md)、[02-architecture.md](../02-architecture.md)、[05-type-system-and-api-spec.md](../05-type-system-and-api-spec.md) |

---

## 2. ADR 状态生命周期规则

- **`Proposed`（提议中）**：设计草案正在评审，尚未合入主干契约。
- **`Accepted`（已采纳）**：当前生效的权威架构决策，源码实现必须严格遵循。
- **`Deprecated`（已废弃）**：因业务场景消亡不再适用。
- **`Superseded by ADR-XXXX`（已被替代）**：被新的架构决策推翻或升级。**注意**：严禁直接删除或篡改历史 ADR 的原始背景与结论，必须通过新建 ADR 记录演进原因并更新旧 ADR 的状态头。

---

## 3. 新增 ADR 标准模板

新建文件命名格式为 `NNNN-short-kebab-title.md`（四位递增序号）：

```markdown
# ADR-NNNN: 决策简短标题

- **状态**：Proposed | Accepted | Deprecated | Superseded by ADR-XXXX
- **日期**：YYYY-MM-DD
- **关联规范**：链接到 docs/ 下的对应规范文件

## 背景与问题上下文（Context）
描述触发该决策的技术背景、业务诉求以及面临的约束条件。

## 备选方案评估（Considered Options）
1. **方案 A**：简述及优缺点。
2. **方案 B**：简述及优缺点。

## 最终决策（Decision）
明确选定的方案及核心设计要点。

## 影响与权衡（Consequences）
- **正向收益**：该决策带来的好处。
- **代价与约束**：引入的限制或需要开发者遵守的约定。
```

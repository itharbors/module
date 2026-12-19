# `@itharbors/module` 设计文档库（Single Source of Truth）

> **权威性声明**：本目录（`docs/`）是 `@itharbors/module` 仓库的**唯一设计源（Single Source of Truth, SSOT）**。仓库内所有源码实现（`source/`）、单元测试（`test/`）、对外说明文档（根目录 `README.md` / `README.zh-CN.md`）以及代码注释，均以本目录下的设计规范与架构决策记录（ADR）为唯一权威依据。

---

## 1. 唯一设计源（SSOT）治理准则

为了防止设计意图在代码迭代中腐化或出现“文档与实现两张皮”，本仓库严格执行以下四项准则：

1. **设计先行（Spec-First Workflow）**
   - 任何涉及**公共 API 签名、生命周期状态机流转、响应式通知语义、TypeScript 类型契约或模块职责边界**的变更，必须先在本目录更新对应的规范文档（必要时新增 ADR），再进行代码实现与测试编写。
2. **单一权威归属（Canonical Ownership）**
   - 每一个设计概念在整个仓库中**只允许有一处权威定义**（详见下方[文档地图](#2-文档导航地图)）。
   - 根目录 `README.md` / `README.zh-CN.md` 仅承担“快速上手与包概览”职责，不重复维护底层状态矩阵或完整契约细节；当任何外部描述、注释与 `docs/` 冲突时，以 `docs/` 为准。
3. **基线与演进显式隔离（Baseline vs. Proposed）**
   - 文档中所有规范均明确标注所处版本状态：
     - **`[当前基线 v1.0.0]`**：与当前主干 `source/` 源码、`test/` 验收套件及 `package.json`（`v1.0.0`）100% 对齐的已上线权威契约。
     - **`[演进规划 / Proposed]`**：面向未来版本探讨或储备的扩展提案（未合入当前运行时前严禁混入基线章节）。
   - 严禁将尚未实现的提案伪装成当前基线，也严禁在未更新 `docs/` 基线规范的情况下擅自偏离既有契约。
4. **架构决策可追溯（ADR Traceability）**
   - 关键技术取舍统一沉淀在 [`./adr/`](./adr/README.md) 目录中。已采纳（`Accepted`）的历史 ADR 保持不可变；若后续推翻原有决策，须新增一篇 ADR 并将旧 ADR 状态更新为 `Superseded by ADR-XXXX`。

---

## 2. 文档导航地图

| 编号 / 目录 | 文档路径 | 权威职责边界（Canonical Scope） |
| :--- | :--- | :--- |
| **01** | [01-overview-and-principles.md](./01-overview-and-principles.md) | **定位、设计原则与术语表**：项目背景、核心设计哲学、能力边界（In-Scope / Out-of-Scope）及全局标准术语（Glossary）。 |
| **02** | [02-architecture.md](./02-architecture.md) | **总体架构设计**：模块分层、核心类关系（`ModuleContainer` / `ModuleData` / `Stash`）、`this` 上下文注入机制、运行期控制流与构建产物结构。 |
| **03** | [03-lifecycle-state-machine.md](./03-lifecycle-state-machine.md) | **生命周期状态机规范**：状态枚举、合法流转矩阵、异步钩子执行与异常语义、并发竞态分析及目标状态机设计。 |
| **04** | [04-reactive-data-and-stash.md](./04-reactive-data-and-stash.md) | **响应式数据与暂存区规范**：`ModuleData` 读写/相等性判断/事件派发语义、`touch` 原地变更机制、`Stash` 非响应式上下文规范与生命周期清理策略。 |
| **05** | [05-type-system-and-api-spec.md](./05-type-system-and-api-spec.md) | **类型系统与公共 API 契约**：所有对外导出符号的精确签名、`ThisType` 上下文推导机制、向后兼容别名契约及当前 TS 类型推导缺陷修复方案。 |
| **06** | [06-competitors-and-roadmap.md](./06-competitors-and-roadmap.md) | **竞品调研、缺陷台账与实施路线图**：同类生态方案横向对比、`v0.2.2` 已知缺陷台账（`ISS-01` ~ `ISS-10`）及 `v1.0` 实施工作包拆解。 |
| **ADR** | [adr/README.md](./adr/README.md) | **架构决策记录库**：记录“为什么这样设计”的背景、备选方案对比与最终决议（ADR-0001 ~ ADR-0008）。 |

---

## 3. 设计文档与源码/测试映射关系

修改源码或排查问题时，请按以下映射表双向同步设计源与代码实现：

| 源码 / 配置文件 | 关联的权威设计文档 | 核心关注点 |
| :--- | :--- | :--- |
| [`source/index.ts`](../source/index.ts) | [02-architecture.md](./02-architecture.md)、[05-type-system-and-api-spec.md](./05-type-system-and-api-spec.md)、[ADR-0008](./adr/0008-single-module-boundary-and-dual-package.md) | 工厂函数 `generateModule` 入口及顶层类型/类完整导出清单 |
| [`source/types.ts`](../source/types.ts) | [03-lifecycle-state-machine.md](./03-lifecycle-state-machine.md)、[05-type-system-and-api-spec.md](./05-type-system-and-api-spec.md)、[ADR-0005](./adr/0005-isolated-context-and-stash-factory.md) | `TModule`、`ModuleContext`、7 状态 `TModuleStatus`、`ModuleContainerOptions` 与 `ThisType` 上下文合成 |
| [`source/module.ts`](../source/module.ts) | [02-architecture.md](./02-architecture.md)、[03-lifecycle-state-machine.md](./03-lifecycle-state-machine.md)、[ADR-0006](./adr/0006-seven-state-fsm-and-osgi-error-semantics.md)、[ADR-0007](./adr/0007-scoped-disposers-and-atomic-reactive-data.md)、[ADR-0008](./adr/0008-single-module-boundary-and-dual-package.md) | `ModuleContainer` 构造、`ModuleContext` 隔离、7 状态机与超时控制、`onUnload`/`onUnregister` LIFO 清理、`onStatusChange`、`execute` 守卫 |
| [`source/module-data.ts`](../source/module-data.ts) | [04-reactive-data-and-stash.md](./04-reactive-data-and-stash.md)、[ADR-0003](./adr/0003-separate-reactive-data-and-stash.md)、[ADR-0007](./adr/0007-scoped-disposers-and-atomic-reactive-data.md) | `ModuleData` 读写、`Object.is` 比对、`patch` 原子提交、`getSnapshot` 冻结缓存、`touch`、`subscribe` 与退订快照安全 |
| [`test/module.spec.js`](../test/module.spec.js) | [03-lifecycle-state-machine.md](./03-lifecycle-state-machine.md)、[05-type-system-and-api-spec.md](./05-type-system-and-api-spec.md)、[06-competitors-and-roadmap.md](./06-competitors-and-roadmap.md) | 7 状态流转、并发拒绝、正向回滚/逆向强退、超时、LIFO 清理与 `execute` 守卫验收测试 |
| [`test/module-data.spec.js`](../test/module-data.spec.js) | [04-reactive-data-and-stash.md](./04-reactive-data-and-stash.md)、[06-competitors-and-roadmap.md](./06-competitors-and-roadmap.md) | 响应式数据读写、`patch`、`getSnapshot` 引用稳定性、`subscribe`、回调内退订与 `touch` 验收测试 |
| [`package.json`](../package.json) / [`tsconfig.json`](../tsconfig.json) | [02-architecture.md](./02-architecture.md)、[ADR-0008](./adr/0008-single-module-boundary-and-dual-package.md) | 纯 `tsc` ESM/CJS 双格式编译产物、`exports` 映射与发布白名单 |

---

## 4. 设计变更标准流程（Change Process）

```mermaid
flowchart LR
    A["提出变更需求 / Bug 分析"] --> B{"是否涉及架构取舍\n或破坏性变更?"}
    B -- "是" --> C["新增或更新 docs/adr/ 记录"]
    B -- "否" --> D["更新 docs/ 对应规范章节"]
    C --> D
    D --> E["同步修改 source/ 源码与类型"]
    E --> F["补充/更新 test/ 验收测试"]
    F --> G["按需同步 README 摘要并通过 CI"]
```

1. **查阅基线**：在动手改代码前，先阅读上述映射表对应的设计文档，确认现有行为属于**刻意设计的契约**还是**已登记的已知缺陷（Known Issue）**。
2. **更新规范**：
   - 若为新特性或契约调整：若存在多方案权衡，先在 `docs/adr/` 创建新 ADR，再更新 `01`~`05` 中对应的规范文档。
   - 若为修复 `06-competitors-and-roadmap.md` 中已登记的缺陷：将该条目从“已知缺陷 / 演进规划”移入对应规范文档的“当前基线”章节。
3. **落地实现与验证**：修改 `source/` 源码，确保 `npm run build` 与 `npm test`（含编译期类型断言与 ESM/CJS 双产物 **100% 行/分支/函数覆盖率门禁**）全部通过，并在 Pull Request 中注明所同步的设计文档路径。

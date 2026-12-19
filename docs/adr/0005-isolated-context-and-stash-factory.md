# ADR-0005: 采用 `stash()` 工厂函数、全可选模块字段与命名空间隔离的 `ModuleContext`

- **状态**：Accepted（已于 `v1.0.0` 落地实现）
- **日期**：2026-12-19
- **关联规范**：[02-architecture.md](../02-architecture.md)、[04-reactive-data-and-stash.md](../04-reactive-data-and-stash.md)、[05-type-system-and-api-spec.md](../05-type-system-and-api-spec.md)
- **演进关系**：保留并深化 [ADR-0003](./0003-separate-reactive-data-and-stash.md) 的双层状态分离原则，升级其运行期 `this` 挂载方式（废止向 `stash` 对象直接注入 `.data` 属性的平铺合并做法）

## 背景与问题上下文（Context）

在 `v0.2.2` 基线实现中，虽然确立了响应式数据（`ModuleData`）与非响应式暂存区（`Stash`）分离的核心思想，但在类型推导与运行期上下文结构上暴露出三个深层问题：

1. **TypeScript 部分泛型参数推导断层（`ISS-01`）**：`generateModule<MyStash>({ data() {...}, method: {...} })` 要求用户显式传入 `Stash` 泛型参数。由于 TypeScript 不支持在同一函数调用中“部分显式指定泛型、部分自动推导”，一旦手传 `Stash` 类型，`data()` 与 `method` 的类型就会退化为默认宽泛类型，导致 `this.data.get(...)` 与 `container.execute(...)` 失去精确类型推导。
2. **`this` 命名空间污染与扩展死锁**：`v0.2.2` 将用户的 `stash` 对象直接作为钩子与方法的 `this`，并通过 `// @ts-ignore` 强行执行 `this.stash.data = this._data`。这种平铺合并使得用户自定义字段与系统保留字段共享同一命名空间——未来容器每增加一项上下文能力（如 `this.status`、`this.onUnload` 清理注册等），都有破坏用户同名字段的风险。
3. **空壳样板代码与跨周期重置缺失**：`v0.2.2` 强制要求必填 `data()` 和 `method: {}`；同时由于 `stash` 没有初始化工厂函数，模块在 `unregister` 后再次 `register` 时无法自动恢复干净的初始暂存结构。

## 备选方案评估（Considered Options）

1. **`Stash` 声明与类型推导**：
   - *方案 A（`stash()` 工厂函数）*：与 `data()` 对称，通过 `stash: () => ({ cache: new Map<string, number>() })` 声明暂存区。零手写泛型即可实现 `Data`、`Stash`、`Method` 全自动推导，且支持容器在注销/重置时重新求值获得全新实例。
   - *方案 B（二阶柯里化 `generateModule<MyStash>()({...})`）*：虽能绕过 TS 部分泛型限制，但调用语法繁琐，且运行期无法获知 `stash` 的干净初始结构以执行自动重置。
2. **`this` 上下文组织形态**：
   - *选项 1（命名空间隔离 `ModuleContext`）*：钩子与 `method` 内的 `this` 绑定为独立的只读上下文门面 `{ readonly data, readonly stash, ... }`，用户通过 `this.data` 访问响应式状态、通过 `this.stash` 访问暂存句柄。
   - *选项 2（保持 `this.<stashProp>` 平铺合并）*：少写一层 `.stash`，但永久锁死 `this` 命名空间的可扩展性，且保留底层类型擦除黑盒。

## 最终决策（Decision）

面向下一代干净目标架构（`v1.0`），采纳 **方案 A + 全可选字段 + 选项 1（命名空间隔离）**：

1. **引入对称的 `stash()` 工厂函数**：通过函数返回值自动推导 `Stash` 类型 `C`，并在容器重置周期用于重建初始暂存对象。
2. **渐进式全可选模块定义**：`data`、`stash`、`method` 均设为可选属性（缺省时自动推导为空结构 `{}`；当模块未定义 `method` 时，编译期禁止调用 `container.execute`）。
3. **纯净的 `ModuleContext` 上下文隔离**：
   - 生命周期钩子与 `method` 函数内的 `this` 统一绑定为 `ModuleContext<Data, Stash>` 对象，显式隔离 `this.data`（`ModuleData<Data>`）与 `this.stash`（`Stash`）。
   - 彻底移除 `this.stash.data = this._data` 的侵入式挂载，为 `ModuleContext` 预留无冲突的系统能力扩展空间（如 `this.status`、`this.onUnload` 等）。

## 影响与权衡（Consequences）

- **正向收益**：
  - 彻底实现 **零手写泛型参数、零 `as` 类型断言、零 `@ts-ignore`** 的端到端 TypeScript 类型推导；
  - 极简模块可仅包含生命周期钩子，无任何冗余空壳样板；
  - `this.data`、`this.stash` 与未来系统级上下文 API 边界清晰、永不撞名；
  - 容器具备了在 `unregister` 时彻底重建干净 `stash` 与 `data` 的能力。
- **代价与约束**：
  - 相较于 `v0.2.2` 的 `this.cache` 平铺写法，升级后需改为 `this.stash.cache`（属于 `v1.0` 明确规划的 Breaking Change）。

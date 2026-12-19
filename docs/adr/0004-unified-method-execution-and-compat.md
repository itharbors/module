# ADR-0004: 通过 `execute` 统一收敛方法调用并保留 `execture` 向后兼容别名

- **状态**：Accepted
- **日期**：2026-12-19
- **关联规范**：[05-type-system-and-api-spec.md](../05-type-system-and-api-spec.md)

## 背景与问题上下文（Context）

1. **调用方式设计**：模块在 `method: { ... }` 中定义了对外能力。若直接将 `method` 对象裸露给调用方（如 `container.method.increment(2)`），一旦调用方解构方法（`const { increment } = container.method; increment(2)`），函数内部的 `this` 将丢失 `container.stash` 绑定；同时宿主无法在统一入口处织入状态检查、异常捕获或跨进程/跨线程 RPC 转发逻辑。
2. **历史拼写兼容问题**：在已发布到 npm 的早期版本（`<= v0.2.2`）中，`ModuleContainer` 的调度方法被误拼写为 `execture(name, ...args)`。直接重命名删除会导致已依赖 `v0.2.x` 的下游项目升级即崩溃；但长期保留错误拼写作为主 API 会严重影响库的可理解性与专业度。

## 备选方案评估（Considered Options）

1. **关于方法暴露机制**：
   - *选项 1*：构造时遍历 `module.method` 并逐个 `.bind(this.stash)` 挂载到容器实例上。缺点是模块方法名容易与容器自有成员（`run`、`status`、`stash`）发生命名冲突。
   - *选项 2*：通过统一的命令式分发入口 `container.execute(name, ...args)` 动态执行 `methods[name].call(this.stash, ...args)`，并统一返回 `Promise`。优点是与容器自身属性完全隔离，且天然适合插件 RPC 调用模型。
2. **关于 `execture` 拼写修正策略**：
   - *选项 A*：立即删除 `execture`，仅保留 `execute`（破坏性变更）。
   - *选项 B*：将正确拼写的 `execute` 设为首要权威 API，同时保留标记了 `@deprecated` JSDoc 的 `execture` 方法委托调用 `this.execute`，直至 `v1.0.0` 大版本再移除。

## 最终决策（Decision）

采纳 **选项 2 + 选项 B**：
1. 确立 `container.execute(name, ...args)` 为模块业务方法对外调用的**唯一标准入口**，所有方法返回值统一通过 `async/await` 归一化为 `Promise`。
2. 在 `v0.x` 全生命周期内保留 `container.execture(name, ...args)` 作为向后兼容别名（内部直接 `return this.execute(name, ...args)`），并通过 `@deprecated` 引导用户迁移；计划在 `v1.0.0` 主版本正式移除 `execture`。

## 影响与权衡（Consequences）

- **正向收益**：彻底杜绝模块方法名与容器核心 API 的命名冲突，保证 `this` 绑定永不丢失，同时实现了对 `v0.2.x` 存量用户的零痛感平滑升级。
- **代价与约束**：同步业务方法通过 `execute` 调用后也会被包装为 `Promise`，外部调用方需统一使用 `await` 处理返回值。

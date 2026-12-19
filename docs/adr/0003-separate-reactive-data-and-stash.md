# ADR-0003: 显式分离响应式数据（`ModuleData`）与非响应式暂存区（`Stash`）

- **状态**：Accepted
- **日期**：2025-05-24
- **关联规范**：[02-architecture.md](../02-architecture.md)、[04-reactive-data-and-stash.md](../04-reactive-data-and-stash.md)

## 背景与问题上下文（Context）

模块在运行期需要维护两类性质截然不同的内部数据：
1. **业务状态数据**（如计数器、配置开关、任务进度）：需要在变更时通知外部或内部订阅者。
2. **运行时实例句柄与缓存**（如原生 `Map`/`Set`、数据库连接、WebSocket 实例、DOM 节点句柄、定时器 ID）：频繁读写或包含大量私有内部槽（Internal Slots），既不需要触发状态监听，也不适合被响应式系统劫持。

如果将所有属性混入同一个基于 ES6 `Proxy` 的深层响应式对象（类似 Vue `reactive` 或 MobX）：
- 原生内置对象（如 `Map`、`WeakMap`、`Date`、第三方 SDK 的 `#private` 私有字段类实例）经过 `Proxy` 包装后极易触发 `TypeError: Method Map.prototype.get called on incompatible receiver` 等底层兼容性异常；
- 高频内部缓存写入会带来不必要的依赖收集与代理拦截开销。

## 备选方案评估（Considered Options）

1. **方案 A：单一 `Proxy` 深层自动劫持所有模块属性**
   - *优点*：读写语法直接（`this.count++`）。
   - *缺点*：破坏含内部槽/私有字段的原生与第三方实例；隐式触发监听难以预期和排查。
2. **方案 B：显式键值响应式容器 `ModuleData`（`this.data`）+ 原生普通对象暂存区 `Stash`（`this`）**
   - *优点*：
     - `ModuleData` 通过显式 `get` / `set` / `touch` 控制状态变更与事件派发时机，行为 100% 确定且无 `Proxy` 兼容黑盒；
     - `Stash` 直接作为钩子和业务方法的原生 `this` 对象，存放任意 `Map`、连接句柄、DOM 引用均保持零开销与 100% 原生引用透明。
   - *缺点*：读写响应式状态需调用 `this.data.get('key')` / `this.data.set('key', val)`；原地修改数组/对象内部属性后需显式调用 `this.data.touch('key')`。

## 最终决策（Decision）

采纳 **方案 B**：
- 模块定义通过 `data()` 返回需要响应式监听的状态初始值，由容器封装为 `ModuleData` 实例并挂载至 `this.data`。
- 容器维护纯对象 `public stash: C`，作为所有生命周期函数与 `method` 函数的 `this` 上下文，并借助 TypeScript `ThisType<{ data: ModuleData<...> } & C>` 提供统一的类型提示。

## 影响与权衡（Consequences）

- **正向收益**：彻底消除了 `Proxy` 代理第三方复杂实例的兼容性陷阱，变更通知边界清晰可控，内存与执行开销极低。
- **代价与约束**：`data` 成为 `stash` 上的系统保留属性名，用户的扩展 Stash 类型 `C` 不可占用 `data` 键名；引用类型原地修改需配合 `this.data.touch(key)` 触发通知。

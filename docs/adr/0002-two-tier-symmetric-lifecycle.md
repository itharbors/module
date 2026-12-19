# ADR-0002: 采用 `register/unregister` 与 `load/unload` 双层对称生命周期

- **状态**：Accepted
- **日期**：2025-04-24
- **关联规范**：[03-lifecycle-state-machine.md](../03-lifecycle-state-machine.md)

## 背景与问题上下文（Context）

在插件化应用与多面板工作台宿主中，一个模块的存活期往往包含两种不同频度的动作：
1. **插件安装/发现与彻底卸载**：整个会话期间通常只发生一次，用于分配基础数据结构、登记插件能力。
2. **功能激活与休眠切换**：例如用户反复打开/关闭某个工作台面板，或按需启用/停用某项后台服务。模块需要释放高开销活跃资源（如事件订阅、轮询定时器、DOM 挂载），但仍保留已注册身份以便下次快速恢复激活。

若仅提供传统的二元生命周期（`init` / `destroy`），宿主在模块暂时休眠时只能将其彻底销毁并在下次使用时重新全量注册，既浪费开销又难以区分“未注册”与“已注册但未激活”状态。

## 备选方案评估（Considered Options）

1. **方案 A：单层二元生命周期（`init` → `destroy`）**
   - *优点*：状态最少（仅 `idle` / `running`）。
   - *缺点*：无法表达“已注册待命（休眠）”阶段，不支持轻量级的反复热挂载/卸载循环。
2. **方案 B：自由钩子事件总线（不强制顺序）**
   - *优点*：调用灵活。
   - *缺点*：模块作者必须在每个钩子内防御非法调用顺序（例如尚未 `register` 就被调用 `load`，或重复调用两次 `load`）。
3. **方案 C：双层对称四阶段有限状态机（`register` → `load` → `unload` → `unregister`）**
   - *优点*：清晰分离冷注册层与热激活层；支持在已注册状态下多次执行 `load` ↔ `unload` 循环；由容器统一拦截非法顺序调用。
   - *缺点*：即使简单模块只关心启动和停止，宿主也需按序驱动两步（`register` + `load`）。

## 最终决策（Decision）

采纳 **方案 C**：
- 定义四个标准生命周期钩子：`register`、`load`、`unload`、`unregister`（在模块定义中均为可选函数）。
- 由 `ModuleContainer.run(name)` 强制校验单向/循环合法路径：
  - 正向启动：`idle` —(`register`)→ `pendding` *(后续规划规范化拼写为 `registered`/`pending`)* —(`load`)→ `running`；
  - 休眠循环：`running` —(`unload`)→ `pendding` —(`load`)→ `running`；
  - 彻底注销：`pendding` —(`unregister`)→ `idle`（禁止从 `running` 跳过 `unload` 直接 `unregister`）。

## 影响与权衡（Consequences）

- **正向收益**：模块作者无需编写防御式状态判断代码：进入 `load` 时必定已完成 `register`；进入 `unregister` 时必定已完成 `unload`。
- **代价与约束**：宿主环境驱动模块启动与销毁时必须严格遵守四阶段状态流转协议。

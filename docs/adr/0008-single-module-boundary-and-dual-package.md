# ADR-0008: 坚守单模块原子边界、补齐 `onStatusChange` 与 `lifecycleTimeoutMs` 原语并采用纯 `tsc` 双格式分发

- **状态**：Accepted（已于 `v1.0.0` 落地实现）
- **日期**：2026-12-19
- **关联规范**：[01-overview-and-principles.md](../01-overview-and-principles.md)、[02-architecture.md](../02-architecture.md)、[03-lifecycle-state-machine.md](../03-lifecycle-state-machine.md)、[05-type-system-and-api-spec.md](../05-type-system-and-api-spec.md)

## 背景与问题上下文（Context）

在完成单模块容器的核心模型（`ModuleContext`、7 状态机、作用域自动清理与原子化 `ModuleData`）设计后，需要明确 `@itharbors/module` `v1.0` 的外围架构边界与工程分发形态：

1. **多模块编排与切面系统的边界取舍**：业务宿主通常管理多个模块，是否应在本包内内置多模块拓扑注册表（`ModuleRegistry`）以及洋葱圈式 `execute` 拦截中间件？
2. **宿主外部可观测性与防死锁原语缺口**：若本包坚守单模块容器定位，上层宿主在编排多个 `ModuleContainer` 时，目前无法订阅 `container.status` 的变化，也缺乏异步生命周期钩子卡死（Promise 永不 resolve）时的超时保护手段。
3. **现代模块生态兼容性（`ISS-09`）**：`v0.2.2` 仅输出 CommonJS 产物且顶层未导出完整辅助类型，在原生 ESM（Node ESM、Vite、现代浏览器）与严格 TypeScript 项目中接入不够顺畅。

## 备选方案评估（Considered Options）

1. **职责边界策略**：
   - *选项 A（大而全内置编排）*：在本包内增加 `ModuleRegistry`、依赖拓扑解析与 `execute` 洋葱圈中间件。缺点是不同宿主（服务端运行时 vs 客户端工作台）的加载、鉴权、通信模型差异巨大，强行内置会导致内核体积与概念复杂度膨胀，违背 [ADR-0001](./0001-zero-dependency-minimal-core.md) 微内核初心。
   - *选项 B（克制的单模块原子原语 + 完备宿主可观测接口）*：本包严格限定为**单模块原子容器**，拒绝内置多模块编排器与重型中间件；同时补齐 `container.onStatusChange(fn)` 状态订阅与可选 `lifecycleTimeoutMs` 钩子超时原语，使上层宿主能以极简代码无侵入地组合编排多个模块容器。
2. **双格式打包链路**：
   - *选项 1*：引入 Rollup / tsup / esbuild 等第三方打包器。
   - *选项 2*：仅使用原生 `tsc` 双配置输出 ESM 与 CommonJS 产物，保持构建链路极简与零额外打包器依赖。

## 最终决策（Decision）

采纳 **选项 B + 选项 2**，确立 `v1.0` 外围与工程边界：

1. **严守单模块原子原语边界**：
   - 明确将多模块注册编排器（`ModuleRegistry`）和 `execute` 洋葱圈中间件划出 `@itharbors/module` 核心范围（Out-of-Scope）。
2. **补齐两项轻量级宿主协作原语**：
   - **`container.onStatusChange(listener: (status, prevStatus) => void): () => void`**：每次 `container.status` 发生跃迁（含进入过渡态与落入稳态/回滚态）时同步触发快照监听器，返回幂等退订函数；
   - **`options.lifecycleTimeoutMs?: number`**：默认不启用（`undefined`）；当配置为正整数毫秒时，若单次生命周期钩子执行耗时超过阈值，自动按超时异常中断并执行 [ADR-0006](./0006-seven-state-fsm-and-osgi-error-semantics.md) 规定的正向回滚或逆向强退清理流程（同时清理内部定时器句柄防止事件循环挂起）。
3. **纯 `tsc` 双格式分发与完整公共类型导出**：
   - 使用原生 `tsc` 构建输出 **ESM + CommonJS 双格式产物**，在 `package.json` 中声明标准 `"exports"` 条件映射与 `"files"` 发布白名单；
   - 顶层入口显式导出：`generateModule`、`ModuleContainer`、`ModuleData` 及全部核心类型（`TModule`、`ModuleContext`、`TModuleStatus`、`TModuleLifeCycle`、`TModuleLifeCycleKeys`、`ModuleContainerOptions`、`DataChange`、`TDisposer`、`TStatusListener`、`TData`、`TStash`、`TMethod`）。

## 影响与权衡（Consequences）

- **正向收益**：内核代码量始终保持在极简百行级规模，零供应链膨胀；上层框架既能监听任意模块的细粒度生命周期状态变化，又能防止故障插件死锁挂起，且无缝支持现代 ESM 与传统 CJS 环境。
- **代价与约束**：多模块依赖拓扑管理与跨模块 RPC 编排由上层宿主框架（如 `harbors`）基于 `ModuleContainer` 原语按自身业务语义构建。

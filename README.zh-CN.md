# `@itharbors/module`

[![NPM](https://img.shields.io/npm/v/@itharbors/module)](https://www.npmjs.com/package/@itharbors/module)
[![CI Status](https://github.com/itharbors/module/actions/workflows/ci.yaml/badge.svg)](https://github.com/itharbors/module/actions/workflows/ci.yaml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](./LICENSE)

[English](./README.md) · [简体中文](./README.zh-CN.md)

零运行时依赖、跨环境通用（Node.js / Browser，原生支持 ESM + CommonJS 双格式）的 TypeScript 轻量单模块生命周期与响应式状态容器。

## 核心特性

- **零手写泛型全自动类型推导**：通过对称的 `data()`、`stash()` 工厂函数与命名空间隔离的 `ModuleContext`，100% 自动推导状态、暂存区以及 `container.execute(...)` 的方法名、参数与返回值类型。
- **7 状态严格互斥状态机**：覆盖 3 个稳态（`idle` / `registered` / `running`）与 4 个过渡态（`registering` / `loading` / `unloading` / `unregistering`），具备“正向回滚、逆向强退”异常安全语义、可选 `lifecycleTimeoutMs` 超时熔断与 `onStatusChange` 状态订阅。
- **原子化响应式数据 `ModuleData`**：支持 `get`、`set`、两阶段原子批量更新 `patch`、引用恒等的只读冻结快照 `getSnapshot()`（`Object.is`）、原地变更通知 `touch`、字段级 `addListener` 与事务级 `subscribe`。
- **LIFO 生命周期作用域自动清理**：通过 `this.onUnload(disposer)` 与 `this.onUnregister(disposer)` 登记托管副作用，按后进先出逆序自动回收并支持多异常 `AggregateError` 聚合。
- **受保护的统一方法入口**：通过 `container.execute(name, ...args)` 统一调度业务方法，默认强制执行 `status === 'running'` 运行态守卫。

## 安装

```bash
npm install @itharbors/module
```

## 快速上手

```ts
import { generateModule } from '@itharbors/module';

export const counterModule = generateModule({
  data: () => ({ count: 10, label: 'clicks' }),
  stash: () => ({
    cache: new Map<string, number>(),
  }),

  register() {
    this.stash.cache.set('registeredAt', Date.now());
    this.onUnregister(() => {
      this.stash.cache.clear();
    });
  },

  load() {
    this.stash.cache.set('bootedAt', Date.now());
    // 在 unload 完成（或 load 抛错回滚）时自动退订，杜绝重复挂载泄漏
    this.onUnload(
      this.data.addListener('count', (next, prev) => {
        console.log(`count 变化: ${prev} -> ${next}`);
      })
    );
  },

  method: {
    async increment(step: number) {
      const next = this.data.get('count') + step;
      this.data.set('count', next);
      return next;
    },
  },
});

const stopWatchingStatus = counterModule.onStatusChange((next, prev) => {
  console.log(`status: ${prev} -> ${next}`);
});

await counterModule.run('register'); // idle -> registering -> registered
await counterModule.run('load');     // registered -> loading -> running

const total = await counterModule.execute('increment', 2); // Promise<number> -> 12
const snapshot = counterModule.data.getSnapshot();         // Readonly<{ count: 12, label: 'clicks' }>

await counterModule.run('unload');     // running -> unloading -> registered
await counterModule.run('unregister'); // registered -> unregistering -> idle（自动清空监听并重建 data/stash）
stopWatchingStatus();
```

## 生命周期状态机

```text
idle ──run('register')──▶ registering ──▶ registered ──run('load')──▶ loading ──▶ running
 ▲                            │             ▲   │                       │           │
 │           (异常回滚)      ◀┘             │   │       (异常回滚)     ◀┘           │
 │                                          │   └────────── unloading ◀─run('unload')┘
 └────────────── unregistering ◀────────────┘
              run('unregister')
```

- 过渡态并发重入或非法跨态调用将立即抛出 `Error: Invalid lifecycle transition: cannot run "${name}" while module status is "${status}"`。
- 正向启动（`register` / `load`）异常时自动回滚至上一稳态并清理已登记的作用域资源；逆向拆卸（`unload` / `unregister`）异常时强制执行清理落地至 `registered` / `idle` 后再抛出异常，杜绝僵尸模块。

## 设计文档（唯一设计源 / SSOT）

[`docs/`](./docs/README.md) 目录是本仓库的**唯一设计源（Single Source of Truth）**，承载全部架构设计规范、公共 API 与类型契约、架构决策记录（ADR）及演进路线图。任何涉及架构、状态机或公共契约的改动均须先行同步至 `docs/`：

- [设计文档库总索引与唯一设计源治理规范](./docs/README.md)
- [01. 项目定位、设计原则与术语表](./docs/01-overview-and-principles.md)
- [02. 总体架构设计](./docs/02-architecture.md)
- [03. 生命周期状态机规范](./docs/03-lifecycle-state-machine.md)
- [04. 响应式数据（`ModuleData`）与暂存区（`Stash`）规范](./docs/04-reactive-data-and-stash.md)
- [05. 类型系统与公共 API 契约规范](./docs/05-type-system-and-api-spec.md)
- [06. 生态竞品对比、已知缺陷台账与演进路线图](./docs/06-competitors-and-roadmap.md)
- [架构决策记录（ADR）](./docs/adr/README.md)

## 本地开发

```bash
npm install
npm run build
npm test
```

## 开源协议

[MIT](./LICENSE)

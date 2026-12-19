# `@itharbors/module`

[![NPM](https://img.shields.io/npm/v/@itharbors/module)](https://www.npmjs.com/package/@itharbors/module)
[![CI Status](https://github.com/itharbors/module/actions/workflows/ci.yaml/badge.svg)](https://github.com/itharbors/module/actions/workflows/ci.yaml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](./LICENSE)

[English](./README.md) · [简体中文](./README.zh-CN.md)

零运行时依赖的 TypeScript / Node.js 轻量模块生命周期与响应式状态容器。

## 核心特性

- **严格有序的生命周期状态机**：强制按 `register` → `load` → `unload` → `unregister` 顺序流转，防止非法状态调用。
- **响应式模块数据**：支持 `this.data.get` / `set` / `addListener` / `removeListener` 监听状态变化。
- **强类型暂存区（Stash）**：在生命周期钩子与业务方法之间通过 `this` 共享类型安全的内存缓存（如 `Map`、连接句柄等）。
- **统一方法调用入口**：通过 `container.execute(name, ...args)` 收敛模块对外方法调用。

## 安装

```bash
npm install @itharbors/module
```

## 快速上手

```ts
import { generateModule } from '@itharbors/module';

export const counterModule = generateModule<{
  cache: Map<string, number>;
}>({
  data() {
    return { count: 10 };
  },

  register() {
    this.cache = new Map();
  },

  load() {
    this.cache.set('bootedAt', Date.now());
    this.data.addListener('count', (next, prev) => {
      console.log(`count 变化: ${prev} -> ${next}`);
    });
  },

  unload() {
    this.cache.clear();
  },

  unregister() {},

  method: {
    async increment(step: number) {
      const next = (this.data.get('count') as number) + step;
      this.data.set('count', next);
      return next;
    },
  },
});

await counterModule.run('register');
await counterModule.run('load');

const total = await counterModule.execute('increment', 2); // 12

await counterModule.run('unload');
await counterModule.run('unregister');
```

> **版本兼容说明**：当前已发布在 npm 上的 `v0.2.2` 方法名为 `execture(...)`；主干源码已补充标准拼写 `execute(...)`，同时保留 `execture(...)` 作为向后兼容别名。

## 本地开发

```bash
npm install
npm run build
npm test
```

## 开源协议

[MIT](./LICENSE)

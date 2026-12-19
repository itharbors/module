# `@itharbors/module`

[![NPM](https://img.shields.io/npm/v/@itharbors/module)](https://www.npmjs.com/package/@itharbors/module)
[![CI Status](https://github.com/itharbors/module/actions/workflows/ci.yaml/badge.svg)](https://github.com/itharbors/module/actions/workflows/ci.yaml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](./LICENSE)

[English](./README.md) · [简体中文](./README.zh-CN.md)

A minimal, zero-dependency module lifecycle and reactive state container for TypeScript and Node.js.

## Features

- **Strict lifecycle transitions**: enforces ordered transitions across `register` → `load` → `unload` → `unregister`.
- **Reactive module data**: observe state mutations (`this.data.get` / `set` / `addListener` / `removeListener`).
- **Scoped instance stash**: share typed in-memory caches (`Map`, connections, timers) across lifecycle hooks and methods via `this`.
- **Unified method entry**: invoke module methods through `container.execute(name, ...args)`.

## Install

```bash
npm install @itharbors/module
```

## Quick Start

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
      console.log(`count changed: ${prev} -> ${next}`);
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

> **Note on npm `v0.2.2` compatibility**: In `v0.2.2` on npm, the method dispatcher was spelled `execture(...)`. Source builds expose `execute(...)` while retaining `execture(...)` as a backward-compatible alias.

## Lifecycle State Machine

```text
idle  ──run('register')──▶  pendding  ──run('load')──▶  running
 ▲                             ▲                          │
 └────run('unregister')────────┴──────run('unload')───────┘
```

Calling a hook out of order throws `Error('The life cycle cannot be executed')`.

## Development

```bash
npm install
npm run build
npm test
```

## License

[MIT](./LICENSE)

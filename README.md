# `@itharbors/module`

[![NPM](https://img.shields.io/npm/v/@itharbors/module)](https://www.npmjs.com/package/@itharbors/module)
[![CI Status](https://github.com/itharbors/module/actions/workflows/ci.yaml/badge.svg)](https://github.com/itharbors/module/actions/workflows/ci.yaml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](./LICENSE)

[English](./README.md) · [简体中文](./README.zh-CN.md)

A minimal, zero-dependency module lifecycle and reactive state container for TypeScript, Node.js, and browsers (dual ESM + CommonJS).

## Features

- **Zero-annotation TypeScript inference**: 100% automatic type inference across `data()`, `stash()`, `method`, and `container.execute(...)` via an isolated `ModuleContext`.
- **7-state mutex lifecycle FSM**: enforces strict transitions across steady states (`idle` / `registered` / `running`) and transitional states (`registering` / `loading` / `unloading` / `unregistering`), with forward rollback, reverse forced teardown, optional `lifecycleTimeoutMs`, and `onStatusChange`.
- **Atomic reactive `ModuleData`**: supports `get`, `set`, two-phase atomic `patch`, reference-stable frozen `getSnapshot()` (`Object.is`), `touch`, field-level `addListener`, and transaction-level `subscribe`.
- **LIFO scoped cleanup**: register teardown callbacks via `this.onUnload(disposer)` and `this.onUnregister(disposer)` with reverse-order execution and `AggregateError` aggregation.
- **Guarded method execution**: invoke module methods through `container.execute(name, ...args)` (enforces `status === 'running'` by default).

## Install

```bash
npm install @itharbors/module
```

## Quick Start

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
    // Automatically unsubscribed when `unload` completes (or if `load` fails)
    this.onUnload(
      this.data.addListener('count', (next, prev) => {
        console.log(`count changed: ${prev} -> ${next}`);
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
await counterModule.run('unregister'); // registered -> unregistering -> idle (resets data & stash)
stopWatchingStatus();
```

## Lifecycle State Machine

```text
idle ──run('register')──▶ registering ──▶ registered ──run('load')──▶ loading ──▶ running
 ▲                            │             ▲   │                       │           │
 │       (rollback on error) ◀┘             │   │  (rollback on error) ◀┘           │
 │                                          │   └────────── unloading ◀─run('unload')┘
 └────────────── unregistering ◀────────────┘
              run('unregister')
```

- Concurrent or out-of-order `run(name)` calls throw `Error: Invalid lifecycle transition: cannot run "${name}" while module status is "${status}"`.
- Forward transitions (`register` / `load`) roll back to the previous steady state and run scoped disposers on error; reverse transitions (`unload` / `unregister`) force cleanup and land in `registered` / `idle` before rethrowing errors to prevent zombie modules.

## Design Documentation (Single Source of Truth)

The [`docs/`](./docs/README.md) directory is the **Single Source of Truth (SSOT)** for all architecture specifications, API/type contracts, ADRs, and evolution roadmaps in this repository. Any design, lifecycle, or public API change must be updated in `docs/` first:

- [Design Docs Index & SSOT Governance](./docs/README.md)
- [01. Overview, Design Principles & Glossary](./docs/01-overview-and-principles.md)
- [02. Architecture & Runtime Context Model](./docs/02-architecture.md)
- [03. Lifecycle State Machine Specification](./docs/03-lifecycle-state-machine.md)
- [04. Reactive Data (`ModuleData`) & `Stash` Specification](./docs/04-reactive-data-and-stash.md)
- [05. Type System & Public API Contract](./docs/05-type-system-and-api-spec.md)
- [06. Competitor Analysis, Known Issues & Roadmap](./docs/06-competitors-and-roadmap.md)
- [Architecture Decision Records (ADRs)](./docs/adr/README.md)

## Development

```bash
npm install
npm run build
npm test
```

## License

[MIT](./LICENSE)

# ADR-0001: 坚持零运行时依赖与跨环境纯 ECMAScript 内核

- **状态**：Accepted
- **日期**：2025-04-24
- **关联规范**：[01-overview-and-principles.md](../01-overview-and-principles.md)、[02-architecture.md](../02-architecture.md)

## 背景与问题上下文（Context）

`@itharbors/module` 作为插件化框架与模块化应用的最底层基石包，会被大量上层插件、服务端套件以及浏览器端工作台面板同时依赖。如果核心包引入了第三方运行时依赖（如 `eventemitter3`、`rxjs`、`inversify`、`reflect-metadata`）或绑定了 Node.js 专有内置模块（如 `node:events`）：
1. 在浏览器或 Web Worker 宿主中打包时，需要配置额外的 Polyfill，显著增加产物体积；
2. 底层依赖的供应链安全漏洞或破坏性升级会传导至所有下游模块；
3. 装饰器元数据（`reflect-metadata`）要求下游使用方同步开启特定的 `tsconfig` 实验性编译选项，接入侵入性过高。

## 备选方案评估（Considered Options）

1. **方案 A：基于 Node.js `EventEmitter` 或第三方事件/状态库构建**
   - *优点*：无需自行编写订阅列表管理逻辑。
   - *缺点*：`node:events` 无法在纯浏览器环境零配置运行；引入外部 npm 依赖破坏微内核纯粹性。
2. **方案 B：基于 TypeScript 装饰器 + `reflect-metadata` 构建类容器**
   - *优点*：面向对象风格明显，便于扩展自动依赖注入。
   - *缺点*：强绑定编译配置，打包体积膨胀，不适合轻量函数式/配置式模块。
3. **方案 C：零运行时依赖，仅使用标准 ECMAScript 语言特性与 TypeScript 纯编译期类型（`ThisType`）**
   - *优点*：0 运行时依赖，产物体积 < 3KB，天然支持 Node.js、Browser、Electron、Web Worker 等所有 JS 运行时；纯编译期类型擦除无任何运行时反射开销。
   - *缺点*：需要自行维护轻量事件映射表与状态机流转校验。

## 最终决策（Decision）

采纳 **方案 C**：
- `package.json` 中**严禁添加任何 `dependencies`（运行时依赖）**，仅保留编译与类型打包所需的 `devDependencies`（如 `typescript`、`dts-bundle-generator`）。
- 源码实现仅使用标准 ECMAScript API（目标兼容 `ES2016+`），不导入任何 `node:*` 运行时模块或 DOM 专有全局对象。
- 单元测试使用 Node.js 原生内置的 `node:test` 与 `node:assert`，避免引入重型测试框架依赖。

## 影响与权衡（Consequences）

- **正向收益**：极致的安装速度、零供应链传递风险、100% 跨前后端同构运行能力。
- **代价与约束**：未来新增任何特性（如并发锁、自动清理、轻量多模块注册表）均须以原生 TypeScript 自研实现，严守体量边界。

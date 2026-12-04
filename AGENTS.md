# 项目指南

- 本项目是 Babel 插件：从 Vue 3 `defineComponent` 的 setup 类型中提取并注入 `props`、`emits`、`slots`。
- 默认使用 AST 解析；复杂类型可通过 `typeResolution: 'typescript'` 启用 TypeScript TypeChecker。
- 类型解析器分别位于 `src/ast-type-resolver.ts` 和 `src/typescript-type-resolver.ts`；保持两种模式独立。
- 修改后运行 `npm test`。

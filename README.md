# @vope/vite-jsx-component-inject

一个 Babel 插件，可根据 Vue 3 `defineComponent` 的 setup 参数类型（函数签名），自动补充组件 options 中的 `props`、`emits` 和 `slots` 字段，并可自动生成组件名称。

支持两种类型解析模式：

- `ast`：默认模式，解析 AST 中的类型声明，并递归解析跨文件导入的类型。
- `typescript`：使用 TypeScript Compiler API，由 TypeChecker 计算类型，适用于 `Pick`、`Partial`、映射类型等复杂类型表达式。

## Babel 配置

以 `babel.config.cjs` 为例：

```js
module.exports = {
  presets: ['@babel/preset-typescript'],
  plugins: [
    [
      '@vope/vite-jsx-component-inject',
      {
        typeResolution: 'ast',
      },
    ],
  ],
}
```

默认函数名为 `defineComponent`。如果项目使用了其他解构导入名称，可通过 `jsxImportDefine` 指定：

```js
module.exports = {
  plugins: [
    [
      '@vope/vite-jsx-component-inject',
      {
        jsxImportDefine: ['defineComponent'],
        jsxImportCtx: 'SetupContext',
      },
    ],
  ],
}
```

插件匹配直接调用的函数标识符；请使用解构导入，不支持 `Vue.defineComponent(...)` 形式。

## 使用示例

```ts
import { defineComponent } from 'vue'
import type { SetupContext } from 'vue'

interface ButtonProps {
  label: string
  disabled?: boolean
}

interface ButtonEmits {
  click: (event: MouseEvent) => void
}

interface ButtonSlots {
  default: (props: { active: boolean }) => unknown
  icon: () => unknown
}

export const Button = defineComponent(
  (props: ButtonProps, ctx: SetupContext<ButtonEmits, ButtonSlots>) => {
    return () => null
  }
)
```

转换后会在 options 中补充类型属性名：

```ts
export const Button = defineComponent(
  (props: ButtonProps, ctx: SetupContext<ButtonEmits, ButtonSlots>) => {
    return () => null
  },
  {
    name: 'Button',
    props: ['label', 'disabled'],
    emits: ['click'],
    slots: ['default', 'icon'],
  }
)
```

如果 options 中已经声明了 `name`、`props`、`emits` 或 `slots`，插件不会覆盖或重复注入对应字段。

### 跨文件类型

默认的 `ast` 模式支持通过命名导入递归解析外部类型，包括其继承的类型：

```ts
// types/base.ts
export interface BaseProps {
  id: string
}

// components/card.ts
import type { BaseProps } from '../types/base'

interface CardProps extends BaseProps {
  title: string
}

const Card = defineComponent((props: CardProps) => {
  return () => null
})
```

`ast` 模式适用于普通接口、类型别名、对象类型、交叉类型和跨文件继承。它不会完整执行 TypeScript 类型计算；遇到复杂类型体操时，可切换至 TypeScript 模式：

```js
[
  '@vope/vite-jsx-component-inject',
  {
    typeResolution: 'typescript',
  },
]
```

TypeScript 模式会读取源文件所在目录向上查找的 `tsconfig.json`，并使用 TypeChecker 解析类型。首次为每个源文件创建 TypeScript Program 会带来额外构建开销。

### 第三方组件类型

从 `node_modules` 中的第三方组件类型继承时，插件不会把第三方声明的字段注入包装组件；只注入包装组件本地声明的字段。这适用于 `props`、`emits` 和 `slots`，并且在 `ast` 与 `typescript` 两种解析模式下行为一致。这样包装组件不会自动重复暴露第三方组件的完整 API。

如果包装组件确实需要声明某个继承自第三方组件的字段，请在本地类型中重新声明该字段；本地声明的字段仍会被注入。

## 配置项

| 配置项 | 类型 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `isInjectName` | `boolean` | `true` | 是否自动注入组件名称 |
| `namePrefix` | `string` | `''` | 自动生成名称时使用的前缀，首字母会转换为大写 |
| `defaultName` | `string` | `'Default'` | 无法从组件变量名或文件名生成名称时使用的名称 |
| `jsxImportDefine` | `string[]` | `['defineComponent']` | 需要识别的组件定义函数名 |
| `jsxImportCtx` | `string` | `'SetupContext'` | setup 第二个参数使用的上下文类型名 |
| `typeResolution` | `'ast' \| 'typescript'` | `'ast'` | Props、Emits 和 Slots 的类型解析模式 |

组件名称优先使用 `defineComponent` 调用赋值的变量名；否则根据文件名生成。`index` 文件会使用其父目录名称。
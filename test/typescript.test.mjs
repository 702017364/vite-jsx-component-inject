import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { transformSync } from '@babel/core'
import plugin from '../dist/index.mjs'

const transform = (code, options = {}, filename = 'D:/src/components/demo.ts') =>
  transformSync(code, {
    filename,
    sourceFileName: filename,
    plugins: [[plugin, { ...options, typeResolution: 'typescript' }]],
    parserOpts: { plugins: ['typescript'] },
  }).code

test('解析外部类型和类型体操', async (context) => {
  const directory = await mkdtemp(join(tmpdir(), 'vope-plugin-ts-'))
  context.after(() => rm(directory, { recursive: true, force: true }))
  await writeFile(join(directory, 'model.ts'), `
    export interface Model {
      name: string
      age: number
      internal: boolean
    }
    export interface Events {
      change: (value: string) => void
    }
    export interface Slots {
      header: (props: { title: string }) => unknown
      footer: () => unknown
    }
  `)
  const filename = join(directory, 'component.ts')
  const code = transform(`
    import type { Model, Events, Slots } from './model'
    type Props = Partial<Pick<Model, 'name' | 'age'>>
    const Demo = defineComponent((props: Props, ctx: SetupContext<Events, Slots>) => {})
  `, {}, filename)

  assert.match(code, /"props": \["name", "age"\]/)
  assert.match(code, /"emits": \["change"\]/)
  assert.match(code, /"slots": \["header", "footer"\]/)
})

test('遵循自定义 ctx 类型名并忽略其他泛型类型', () => {
  const customCtx = transform(`
    interface Events { change: string }
    const Demo = defineComponent(
      (props: { id: string }, ctx: CustomContext<Events>) => {}
    )
  `, { jsxImportCtx: 'CustomContext' })
  assert.match(customCtx, /"emits": \["change"\]/)

  const unrelatedCtx = transform(`
    interface Events { change: string }
    const Demo = defineComponent(
      (props: { id: string }, ctx: OtherContext<Events>) => {}
    )
  `, { jsxImportCtx: 'CustomContext' })
  assert.doesNotMatch(unrelatedCtx, /"emits"/)
})

test('联合 Props 注入所有分支字段', () => {
  const code = transform(`
    type Props =
      | { kind: 'text'; text: string }
      | { kind: 'count'; count: number }
    const Demo = defineComponent((props: Props) => {})
  `)

  assert.match(code, /"props": \[(?=[^\]]*"kind")(?=[^\]]*"text")(?=[^\]]*"count")[^\]]+\]/)
})

test('解析映射类型和条件类型', () => {
  const code = transform(`
    interface Model {
      id: string
      title: string
      internal: boolean
    }
    type PublicProps<T> = {
      [K in keyof T as K extends 'internal' ? never : K]?: T[K]
    }
    type Props = PublicProps<Model>
    const Demo = defineComponent((props: Props) => {})
  `)

  assert.match(code, /"props": \[(?=[^\]]*"id")(?=[^\]]*"title")[^\]]+\]/)
  assert.doesNotMatch(code.match(/"props": \[[^\]]*\]/)?.[0] || '', /internal/)
})

test('包装第三方组件时只注入本地 props/emits 并保留 attrs 转发', async (context) => {
  const directory = await mkdtemp(join(tmpdir(), 'vope-plugin-ts-wrapper-'))
  context.after(() => rm(directory, { recursive: true, force: true }))
  const packageDirectory = join(directory, 'node_modules', 'third-party-ui')
  await mkdir(packageDirectory, { recursive: true })
  await writeFile(join(packageDirectory, 'package.json'), JSON.stringify({
    name: 'third-party-ui',
    types: 'index.d.ts',
  }))
  await writeFile(join(packageDirectory, 'index.d.ts'), `
    export interface ButtonProps {
      modelValue: string
      disabled?: boolean
    }
    export interface ButtonEmits {
      updateModelValue: (value: string) => void
      focus: () => void
    }
    export interface ButtonSlots {
      externalOnly: () => unknown
      header: () => unknown
    }
  `)
  const filename = join(directory, 'wrapper.ts')
  const code = transform(`
    import type { ButtonProps, ButtonEmits, ButtonSlots } from 'third-party-ui'
    interface Props extends ButtonProps {
      label: string
      modelValue: number
    }
    interface Emits extends ButtonEmits {
      confirm: (value: string) => void
      focus: (event: FocusEvent) => void
    }
    interface Slots extends ButtonSlots {
      local: () => unknown
      header: (props: { title: string }) => unknown
    }
    const WrappedButton = defineComponent(
      (props: Props, ctx: SetupContext<Emits, Slots>) =>
        h(ThirdPartyButton, { ...ctx.attrs })
    )
  `, {}, filename)

  assert.match(code, /"props": \[(?=[^\]]*"label")(?=[^\]]*"modelValue")[^\]]+\]/)
  assert.match(code, /"emits": \[(?=[^\]]*"confirm")(?=[^\]]*"focus")[^\]]+\]/)
  assert.doesNotMatch(code.match(/"props": \[[^\]]*\]/)?.[0] || '', /disabled/)
  assert.doesNotMatch(code.match(/"emits": \[[^\]]*\]/)?.[0] || '', /updateModelValue/)
  assert.match(code, /"slots": \[(?=[^\]]*"local")(?=[^\]]*"header")[^\]]+\]/)
  assert.doesNotMatch(code.match(/"slots": \[[^\]]*\]/)?.[0] || '', /externalOnly/)
  assert.match(code, /ThirdPartyButton,\s*\{\s*\.\.\.ctx\.attrs\s*\}/)
})

test('无文件名时不因 TypeScript 类型解析器初始化失败', () => {
  const result = transformSync(`
    interface Props { id: string }
    const Demo = defineComponent((props: Props) => {})
  `, {
    plugins: [[plugin, { typeResolution: 'typescript' }]],
    parserOpts: { plugins: ['typescript'] },
  })

  assert.ok(result?.code)
})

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
    plugins: [[plugin, options]],
    parserOpts: { plugins: ['typescript'] },
  }).code

test('注入 props、emits、slots 和 name', () => {
  const code = transform(`
    interface Props { foo: string }
    interface Emits { change: string }
    interface Slots { header: unknown; footer: { id: string } }
    const Demo = defineComponent(
      (props: Props, ctx: SetupContext<Emits, Slots>) => {}
    )
  `)

  assert.match(code, /"name": "Demo"/)
  assert.match(code, /"props": \["foo"\]/)
  assert.match(code, /"emits": \["change"\]/)
  assert.match(code, /"slots": \["header", "footer"\]/)
})

test('已有 slots option 时不重复注入', () => {
  const code = transform(`
    interface Slots { header: unknown }
    const Demo = defineComponent(
      (props: {}, ctx: SetupContext<{}, Slots>) => {},
      { slots: ['existing'] }
    )
  `)

  assert.equal((code.match(/(?:['"]slots['"]|slots)\s*:\s*\[/g) || []).length, 1)
  assert.match(code, /slots:\s*\['existing'\]/)
})

test('字符串形式的 options 字段不重复注入', () => {
  const code = transform(`
    interface Props { foo: string }
    const Demo = defineComponent(
      (props: Props) => {},
      { 'props': [], 'name': 'Keep' }
    )
  `)

  assert.equal((code.match(/['"]name['"]:\s*['"]Keep['"]/g) || []).length, 1)
  assert.equal((code.match(/['"]props['"]:\s*\[\]/g) || []).length, 1)
  assert.equal(code.includes('"props": ["foo"]'), false)
})

test('类型不可解析时仍向已有 options 注入 name', () => {
  const code = transform(`
    const Demo = defineComponent(() => {}, { inheritAttrs: false })
  `)

  assert.match(code, /"name": "Demo"/)
  assert.equal(code.includes('defineComponent(() => {}, {},'), false)
})

test('支持内联 props 和 interface 继承', () => {
  const code = transform(`
    interface BaseProps { id: number }
    interface Props extends BaseProps { title: string }
    const Demo = defineComponent((props: Props) => {})
  `)

  assert.match(code, /"props": \[(?:["]title["], ["]id["]|["]id["], ["]title["])\]/)
})

test('解析前向声明的类型', () => {
  const code = transform(`
    const Demo = defineComponent((props: Props) => {})
    interface Props { foo: string }
  `)

  assert.match(code, /"props": \["foo"\]/)
})

test('支持内联 props 和交叉类型别名', () => {
  const inline = transform(`
    const Demo = defineComponent((props: { foo: string }) => {})
  `)
  assert.match(inline, /"props": \["foo"\]/)

  const alias = transform(`
    interface BaseProps { id: number }
    type Props = BaseProps & { title: string }
    const Demo = defineComponent((props: Props) => {})
  `)
  assert.match(alias, /"props": \[(?:["]title["], ["]id["]|["]id["], ["]title["])\]/)
})

test('匿名组件回退时使用自定义名称前缀和默认名称', () => {
  const code = transform(
    `defineComponent(() => {})`,
    { namePrefix: 'App', defaultName: 'Fallback' },
    'D:/src/components/my-page.ts'
  )

  assert.match(code, /"name": "AppMyPage"/)
})

test('递归解析外部文件中的 Props', async (context) => {
  const directory = await mkdtemp(join(tmpdir(), 'vope-plugin-'))
  context.after(() => rm(directory, { recursive: true, force: true }))
  await mkdir(join(directory, 'types'))
  await writeFile(join(directory, 'types', 'base.ts'), `
    export interface RootProps {
      id: string
    }
  `)
  await writeFile(join(directory, 'types', 'shared.ts'), `
    import type { RootProps } from './base'
    export interface SharedProps extends RootProps {
      active: boolean
    }
  `)
  const filename = join(directory, 'component.ts')
  const code = transform(`
    import type { SharedProps as BaseProps } from './types/shared'
    interface Props extends BaseProps { title: string }
    const Demo = defineComponent((props: Props) => {})
  `, {}, filename)

  assert.match(code, /"props": \[(?:["]title["], ["]active["], ["]id["]|["]id["], ["]active["], ["]title["])\]/)
})

test('解析 tsconfig 路径别名、目录入口和重新导出', async (context) => {
  const directory = await mkdtemp(join(tmpdir(), 'vope-plugin-paths-'))
  context.after(() => rm(directory, { recursive: true, force: true }))
  await mkdir(join(directory, 'types', 'shared'), { recursive: true })
  await writeFile(join(directory, 'tsconfig.json'), JSON.stringify({
    compilerOptions: {
      baseUrl: '.',
      paths: { '@shared': ['types/shared/index.ts'] },
    },
  }))
  await writeFile(join(directory, 'types', 'shared', 'base.ts'), `
    export interface BaseProps {
      id: string
    }
  `)
  await writeFile(join(directory, 'types', 'shared', 'props.ts'), `
    import type { BaseProps } from './base'
    export interface SharedProps extends BaseProps {
      active: boolean
    }
  `)
  await writeFile(join(directory, 'types', 'shared', 'index.ts'), `
    export { SharedProps as PublicProps } from './props'
  `)
  const filename = join(directory, 'component.ts')
  const code = transform(`
    import type { PublicProps as Props } from '@shared'
    const Demo = defineComponent((props: Props) => {})
  `, {}, filename)

  assert.match(code, /"props": \[(?:["]id["], ["]active["]|["]active["], ["]id["])\]/)
})

test('包装第三方组件时只注入本地 props/emits 并保留 attrs 转发', async (context) => {
  const directory = await mkdtemp(join(tmpdir(), 'vope-plugin-wrapper-'))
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

test('无文件名时不因 AST 类型解析器初始化失败', () => {
  const result = transformSync(`
    interface Props { id: string }
    const Demo = defineComponent((props: Props) => {})
  `, {
    plugins: [[plugin, {}]],
    parserOpts: { plugins: ['typescript'] },
  })

  assert.ok(result?.code)
})

test('同一文件中的多个组件分别使用各自的 Props 类型', () => {
  const code = transform(`
    interface FirstProps { first: string }
    const First = defineComponent((props: FirstProps) => {})
    interface SecondProps { second: string }
    const Second = defineComponent((props: SecondProps) => {})
  `)

  assert.match(code, /"props": \["first"\]/)
  assert.match(code, /"props": \["second"\]/)
})

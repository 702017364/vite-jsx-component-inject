import { NodePath } from '@babel/traverse'
import { ArrowFunctionExpression, FunctionExpression } from '@babel/types'

type VField = 'props' | 'emits' | 'slots'

const fields: VField[] = ['props', 'emits', 'slots']

interface AnalyzeOptions { 
  name: boolean
  injects: VField[]
}

export interface LocalType {
  keys: string[]
  warn?: string
  bases?: string[]
  externalKeys?: string[]
  ownKeys?: string[]
}

export default class Analyze {
  locals: Record<string, LocalType> = {}

  jsxImportCtx = ''

  isInjectName = true

  private visible(local: LocalType | false): LocalType | false {
    if (!local) return false
    const externalKeys = new Set(local.externalKeys)
    const keys = local.keys.filter((key) => !externalKeys.has(key))
    return keys.length ? { keys, warn: local.warn } : false
  }

  private param(path?: NodePath, cache = new Set<string>()): LocalType | false {
    if (!path) return false
    if (path.isTSTypeReference()) {
      const tn = path.get('typeName')
      let name: string | undefined
      if (tn.isIdentifier()) {
        name = tn.node.name
      } else if (tn.isTSQualifiedName()) {
        name = tn.toString()
      }
      if (!name) return false
      return this.visible(this.resolveLocal(name, cache))
    }
    if (path.isTSTypeLiteral()) {
      return this.members(path.get('members'))
    }
    if (path.isTSIntersectionType()) {
      const keys = new Set<string>()
      for (const type of path.get('types')) {
        const result = this.param(type, cache)
        if (result) {
          result.keys.forEach((key: string) => keys.add(key))
        }
      }
      return keys.size ? { keys: [...keys] } : false
    }
    if (path.isTSParenthesizedType()) {
      return this.param(path.get('typeAnnotation'), cache)
    }
    if (path.isTSTypeOperator()) {
      return this.param(path.get('typeAnnotation'), cache)
    }
    return false
  }

  private resolveLocal(name: string, cache: Set<string>): LocalType | false {
    if (cache.has(name)) return false
    const local = this.locals[name]
    if (!local) return false
    cache.add(name)
    const keys = new Set(local.keys)
    const externalKeys = new Set(local.externalKeys)
    local.bases?.forEach((base) => {
      const result = this.resolveLocal(base, new Set(cache))
      if (result) {
        result.keys.forEach((key) => keys.add(key))
        result.externalKeys?.forEach((key) => externalKeys.add(key))
      }
    })
    cache.delete(name)
    local.ownKeys?.forEach((key) => externalKeys.delete(key))
    return keys.size
      ? { keys: [...keys], externalKeys: [...externalKeys], ownKeys: local.ownKeys, warn: local.warn }
      : false
  }

  private members(elements: NodePath[]) {
    const keys: string[] = []
    for (const element of elements) {
      if (element.isTSPropertySignature() || element.isTSMethodSignature()) {
        const key = element.get('key')
        if (Array.isArray(key)) continue
        if (key.isIdentifier()) {
          keys.push(key.node.name)
        } else if (key.isStringLiteral()) {
          keys.push(key.node.value)
        }
      }
    }
    return keys.length ? { keys } : false
  }

  private ctx(path?: NodePath) {
    if (!path) return
    const ta = path.get('typeAnnotation')
    if (Array.isArray(ta) || !ta.isTSTypeAnnotation()) return
    const annotation = ta.get('typeAnnotation')
    if (Array.isArray(annotation) || !annotation.isTSTypeReference()) return
    const tn = annotation.get('typeName')
    if (!tn.isIdentifier() || tn.node.name !== this.jsxImportCtx) return
    const parameters = annotation.get('typeArguments')
    if (!parameters.isTSTypeParameterInstantiation()) return
    const params = parameters.get('params')
    return {
      emits: this.param(params[0]),
      slots: this.param(params[1]),
    }
  }

  private props(path: NodePath) { 
    if (!path.isIdentifier() && !path.isObjectPattern()) return false
    const ta = path.get('typeAnnotation')
    if(!ta.isTSTypeAnnotation()) return false
    const annotation = ta.get('typeAnnotation')
    return Array.isArray(annotation)
      ? false
      : this.param(annotation) || false
  }

  setup(path: NodePath<FunctionExpression | ArrowFunctionExpression>) { 
    const [props, ctx] = path.get('params')
    if (!props) return false
    const caches = {} as Partial<Record<VField, string[]>>
    const propsResult = this.props(props)
    if (propsResult) { 
      const { keys, warn } = propsResult
      if (keys.length) { 
        caches.props = keys
        warn && console.warn(warn)
      }
    }
    const context = this.ctx(ctx)
    if (context) {
      for (const field of ['emits', 'slots'] as const) {
        const result = context[field]
        if (result && result.keys.length) {
          caches[field] = result.keys
          result.warn && console.warn(result.warn)
        }
      }
    }
    return caches
  }

  options(path?: NodePath): AnalyzeOptions | false { 
    if (!path) { 
      return {
        name: this.isInjectName,
        injects: fields,
      }
    }
    if (!path.isObjectExpression()) return false
    const properties = path.get('properties').reduce<Record<string, true>>((caches, path) => {
      if (path.isObjectProperty() || path.isObjectMethod()) {
        const key = path.get('key')
        if (key.isIdentifier()) { 
          caches[key.node.name] = true
        } else if (key.isStringLiteral()) {
          caches[key.node.value] = true
        }
      }
      return caches
    }, {})
    const injects: VField[] = []
    fields.forEach((field) => { 
      field in properties || injects.push(field)
    })
    return {
      name: this.isInjectName ? 'name' in properties === false : false,
      injects,
    }
  }

  clear() { 
    this.locals = {}
  }
}
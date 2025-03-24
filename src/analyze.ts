import { NodePath } from '@babel/traverse'
import { ArrowFunctionExpression, FunctionExpression, ObjectProperty } from '@babel/types'

type VField = 'props' | 'emits' | 'slots'

const fields: VField[] = ['props', 'emits']

interface AnalyzeOptions { 
  name: boolean
  injects: VField[]
}

export default class Analyze {
  locals: Record<string, string[]> = {}

  jsxImportCtx = ''

  isInjectName = true

  private param(path?: NodePath) {
    if (!path || !path.isTSTypeReference()) return
    const { locals } = this
    const tn = path.get('typeName')
    if (tn.isIdentifier()) {
      return locals[tn.node.name]
    } else if (tn.isTSQualifiedName()) {
      return locals[tn.toString()]
    }
  }

  private ctx(path?: NodePath) {
    if (!path || !path.isIdentifier()) return
    const annotation = path.get('typeAnnotation').get('typeAnnotation')
    if (Array.isArray(annotation) || !annotation.isTSTypeReference()) return
    const tn = annotation.get('typeName')
    if (!tn.isIdentifier() || tn.node.name !== this.jsxImportCtx) return
    const parameters = annotation.get('typeParameters')
    if (!parameters.isTSTypeParameterInstantiation()) return
    const params = parameters.get('params')
    return {
      emits: this.param(params[0]),
      slots: this.param(params[1]),
    }
  }

  private props(path: NodePath) { 
    if (!path.isIdentifier()) return false
    const annotation = path.get('typeAnnotation').get('typeAnnotation')
    return Array.isArray(annotation)
      ? false
      : this.param(annotation) || false
  }

  setup(path: NodePath<FunctionExpression | ArrowFunctionExpression>) { 
    const [props, ctx] = path.get('params')
    if (!props) return false
    const caches = {} as Partial<Record<VField, string[]>>
    const propsResult = this.props(props)
    if (propsResult && propsResult.length) { 
      caches.props = propsResult
    }
    const { emits, slots } = this.ctx(ctx) || {}
    if (emits && emits.length) { 
      caches.emits = emits
    }
    if (slots && slots.length) { 
      caches.slots = slots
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
    const properties = path.get('properties').reduce<Record<string, NodePath<ObjectProperty>>>((caches, path) => { 
      if (path.isObjectProperty()) { 
        const key = path.get('key')
        if (key.isIdentifier()) { 
          caches[key.node.name] = path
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
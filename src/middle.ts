import { NodePath } from '@babel/traverse'
import { arrayExpression, CallExpression, objectExpression, ObjectProperty, objectProperty, stringLiteral, TSInterfaceDeclaration, TSTypeAliasDeclaration, TSTypeElement } from '@babel/types'
import Analyze from './analyze'
import Name from './name'
import Prefix from './prefix'

export default class Middle { 
  private analyze = new Analyze()

  private name = new Name()

  jsxImportDefine: Record<string, string> = {}

  namePrefix = ''

  defaultName = ''

  prefix = new Prefix()

  private next = false

  get isInjectName() { 
    return this.analyze.isInjectName
  }
  set isInjectName(value) { 
    this.analyze.isInjectName = value
  }

  get jsxImportCtx() { 
    return this.analyze.jsxImportCtx
  }
  set jsxImportCtx(value) { 
    this.analyze.jsxImportCtx = value
  }

  initializa(filename?: string, isNext = true) {
    this.name.filename = filename
    this.next = isNext
  }

  isNext() { 
    return this.next
  }

  extract(path: NodePath<CallExpression>) {
    const callee = path.get('callee')
    if (!callee.isIdentifier() || callee.node.name in this.jsxImportDefine === false) return
    const [setup, options] = path.get('arguments')
    if (!setup || (!setup.isFunctionExpression() && !setup.isArrowFunctionExpression()) || (options && !options.isObjectExpression())) return
    const result = this.analyze.options(options)
    if (!result) return
    const { name, injects } = result
    if (!name && injects.length === 0) return
    this.name.call = path
    const data = this.analyze.setup(setup)
    if (data) {
      const properties: ObjectProperty[] = []
      name && properties.push(
        objectProperty(
          stringLiteral('name'),
          stringLiteral(this.name.generate())
        )
      )
      injects.forEach((inject) => { 
        inject in data && properties.push(
          objectProperty(
            stringLiteral(inject),
            arrayExpression(
              data[inject]?.map((value) => stringLiteral(value))
            )
          )
        )
      })
      if (!options && properties.length) {
        const exp = objectExpression(properties)
        path.node.arguments.push(exp)
      } else if(options) { 
        options.node.properties.push(...properties)
      }
    } else if (name) { 
      path.node.arguments.push(
        objectExpression([
          objectProperty(
            stringLiteral('name'),
            stringLiteral(this.name.generate())
          )
        ])
      )
    }
  }

  private collectKeys(container: NodePath<TSInterfaceDeclaration | TSTypeAliasDeclaration>, elements: NodePath<TSTypeElement>[], warn?: string) { 
    const keys: string[] = []
    if(elements.some((element) => { 
      if (element.isTSPropertySignature() || element.isTSMethodSignature()) {
        const key = element.get('key')
        if (Array.isArray(key)) return true
        if (key.isIdentifier()) {
          keys.push(key.node.name)
        } else if (key.isStringLiteral()) {
          keys.push(key.node.value)
        } else { 
          return true
        }
      } else { 
        return true
      }
    })) return
    this.analyze.locals[this.prefix.valueOf(container.node.id.name)] = {
      keys,
      warn,
    }
  }

  collect(path: NodePath<TSInterfaceDeclaration | TSTypeAliasDeclaration>) { 
    if (path.isTSInterfaceDeclaration()) {
      const { extends: _extends } = path.node
      this.collectKeys(
        path,
        path.get('body').get('body'),
        _extends && _extends.length
          ? `\x1b[33m插件将忽略被继承者 第${path.node.loc?.start.line}行 ${path.node.id.name} ${this.name.filename}\x1b[0m`
          : void 0
      )
    } else { 
      const annotation = path.get('typeAnnotation')
      if (Array.isArray(annotation) || !annotation.isTSTypeLiteral()) return
      this.collectKeys(path, annotation.get('members'))
    }
  }

  clear() { 
    this.next = false
    this.analyze.clear()
    this.name.clear()
    this.prefix.clear()
  }
}
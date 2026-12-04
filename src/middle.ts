import { NodePath } from '@babel/traverse'
import { arrayExpression, CallExpression, objectExpression, ObjectProperty, objectProperty, stringLiteral, TSInterfaceDeclaration, TSTypeAliasDeclaration } from '@babel/types'
import Analyze from './analyze'
import AstTypeResolver from './ast-type-resolver'
import Name from './name'
import Prefix from './prefix'
import { TypeResolutionMode } from './type-resolver'
import TypeScriptTypeResolver from './typescript-type-resolver'

export default class Middle { 
  private analyze = new Analyze()

  private name = new Name()

  jsxImportDefine: Record<string, string> = {}

  namePrefix = ''

  defaultName = ''

  prefix = new Prefix()

  private next = false
  private pending: NodePath<CallExpression>[] = []
  private astTypeResolver?: AstTypeResolver
  private typescriptTypeResolver?: TypeScriptTypeResolver
  typeResolution: TypeResolutionMode = 'ast'

  get isInjectName() { 
    return this.analyze.isInjectName
  }
  set isInjectName(value) { 
    this.analyze.isInjectName = value
  }

  setNameConfig() {
    this.name.namePrefix = this.namePrefix
    this.name.defaultName = this.defaultName
  }

  get jsxImportCtx() { 
    return this.analyze.jsxImportCtx
  }
  set jsxImportCtx(value) { 
    this.analyze.jsxImportCtx = value
  }

  initializa(filename?: string, source = '', typeResolution: TypeResolutionMode = 'ast', isNext = true) {
    this.name.filename = filename
    this.setNameConfig()
    this.typeResolution = typeResolution
    this.astTypeResolver = filename && typeResolution === 'ast'
      ? new AstTypeResolver(filename, source, this.analyze, this.prefix)
      : void 0
    this.typescriptTypeResolver = filename && typeResolution === 'typescript'
      ? new TypeScriptTypeResolver(filename, source, this.jsxImportCtx)
      : void 0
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
    const data = this.typeResolution === 'typescript'
      ? this.typescriptTypeResolver?.getSetupData({ start: setup.node.start ?? void 0 })
      : this.astTypeResolver?.setup(setup)
    const properties: ObjectProperty[] = []
    name && properties.push(
      objectProperty(
        stringLiteral('name'),
        stringLiteral(this.name.generate())
      )
    )
    data && injects.forEach((inject) => {
      inject in data && properties.push(
        objectProperty(
          stringLiteral(inject),
          arrayExpression(
            data[inject]?.map((value) => stringLiteral(value)) || []
          )
        )
      )
    })
    if (!properties.length) return
    if (!options) {
      path.node.arguments.push(objectExpression(properties))
    } else {
      options.node.properties.push(...properties)
    }
  }

  queue(path: NodePath<CallExpression>) {
    this.pending.push(path)
  }

  flush() {
    this.pending.forEach((path) => this.extract(path))
    this.pending = []
  }

  collectImportedTypes() {
    const imported = this.astTypeResolver?.getImportedTypes()
    if (!imported) return
    Object.entries(imported).forEach(([name, type]) => {
      this.analyze.locals[name] = type
    })
  }

  collect(path: NodePath<TSInterfaceDeclaration | TSTypeAliasDeclaration>) { 
    this.astTypeResolver?.collect(path)
  }

  clear() { 
    this.next = false
    this.pending = []
    this.astTypeResolver = void 0
    this.typescriptTypeResolver = void 0
    this.analyze.clear()
    this.name.clear()
    this.prefix.clear()
  }
}
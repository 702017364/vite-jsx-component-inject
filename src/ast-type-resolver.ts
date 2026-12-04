import ts from 'typescript'
import { resolve, dirname, extname } from 'path'
import { NodePath } from '@babel/traverse'
import { ArrowFunctionExpression, FunctionExpression, TSInterfaceDeclaration, TSTypeAliasDeclaration, TSTypeElement } from '@babel/types'
import Analyze, { LocalType } from './analyze'
import Prefix from './prefix'

const scriptKind = (filename: string) => {
  const extension = extname(filename).toLowerCase()
  if (extension === '.tsx') return ts.ScriptKind.TSX
  if (extension === '.jsx') return ts.ScriptKind.JSX
  if (extension === '.js') return ts.ScriptKind.JS
  return ts.ScriptKind.TS
}

const normalized = (filename: string) => resolve(filename).toLowerCase()

export default class AstTypeResolver {
  private readonly analyze: Analyze
  private readonly prefix: Prefix
  private readonly filename: string
  private readonly sourceFile: ts.SourceFile
  private readonly options: ts.CompilerOptions
  private readonly moduleCache = new Map<string, ts.SourceFile>()
  private readonly keysCache = new Map<string, LocalType>()

  constructor(filename: string, source: string, analyze: Analyze, prefix: Prefix) {
    this.analyze = analyze
    this.prefix = prefix
    this.filename = resolve(filename)
    this.sourceFile = ts.createSourceFile(
      this.filename,
      source,
      ts.ScriptTarget.Latest,
      true,
      scriptKind(filename)
    )
    this.moduleCache.set(normalized(this.filename), this.sourceFile)
    this.options = this.readCompilerOptions()
  }

  private readCompilerOptions() {
    const configPath = ts.findConfigFile(dirname(this.filename), ts.sys.fileExists)
    if (!configPath) {
      return {
        target: ts.ScriptTarget.Latest,
        module: ts.ModuleKind.ESNext,
        moduleResolution: ts.ModuleResolutionKind.Bundler,
        allowJs: true,
        skipLibCheck: true,
      }
    }

    const config = ts.readConfigFile(configPath, ts.sys.readFile)
    if (config.error) {
      throw new Error(ts.flattenDiagnosticMessageText(config.error.messageText, '\n'))
    }
    const parsed = ts.parseJsonConfigFileContent(
      config.config,
      ts.sys,
      dirname(configPath),
      undefined,
      configPath
    )
    const errors = parsed.errors.filter((diagnostic) => diagnostic.category === ts.DiagnosticCategory.Error)
    if (errors.length) {
      throw new Error(errors.map((diagnostic) =>
        ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n')
      ).join('\n'))
    }
    return parsed.options
  }

  private loadModule(filename: string) {
    const key = normalized(filename)
    const cached = this.moduleCache.get(key)
    if (cached) return cached
    const source = ts.sys.readFile(filename)
    if (source === undefined) return
    const file = ts.createSourceFile(filename, source, ts.ScriptTarget.Latest, true, scriptKind(filename))
    this.moduleCache.set(key, file)
    return file
  }

  private resolveModule(specifier: string, containingFile: string) {
    const result = ts.resolveModuleName(specifier, containingFile, this.options, ts.sys).resolvedModule
    return result
  }

  private localTypes(sourceFile: ts.SourceFile) {
    const declarations = new Map<string, ts.InterfaceDeclaration | ts.TypeAliasDeclaration>()
    sourceFile.forEachChild((node) => {
      if ((ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node)) && node.name) {
        declarations.set(node.name.text, node)
      }
    })
    return declarations
  }

  private importedType(sourceFile: ts.SourceFile, name: string) {
    for (const statement of sourceFile.statements) {
      if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) continue
      const clause = statement.importClause
      const bindings = clause?.namedBindings
      if (!bindings || !ts.isNamedImports(bindings)) continue
      for (const element of bindings.elements) {
        if (element.name.text !== name) continue
        const exportedName = element.propertyName?.text || element.name.text
        const target = this.resolveModule(statement.moduleSpecifier.text, sourceFile.fileName)
        if (!target) return
        return this.exportedType(target.resolvedFileName, exportedName, new Set<string>())
      }
    }
  }

  private exportedType(filename: string, name: string, visited: Set<string>): LocalType | undefined {
    const key = `${normalized(filename)}#${name}`
    if (visited.has(key)) return
    visited.add(key)
    const sourceFile = this.loadModule(filename)
    if (!sourceFile) return
    const declarations = this.localTypes(sourceFile)
    const declaration = declarations.get(name)
    if (declaration && this.isExported(declaration)) {
      return this.collectDeclaration(sourceFile, declaration, visited)
    }

    for (const statement of sourceFile.statements) {
      if (!ts.isExportDeclaration(statement)) continue
      if (!statement.exportClause && statement.moduleSpecifier && ts.isStringLiteral(statement.moduleSpecifier)) {
        const target = this.resolveModule(statement.moduleSpecifier.text, sourceFile.fileName)
        const result = target && this.exportedType(target.resolvedFileName, name, visited)
        if (result) return result
      } else if (statement.exportClause && ts.isNamedExports(statement.exportClause)) {
        const element = statement.exportClause.elements.find((item) => item.name.text === name)
        if (!element) continue
        const localName = element.propertyName?.text || element.name.text
        if (statement.moduleSpecifier && ts.isStringLiteral(statement.moduleSpecifier)) {
          const target = this.resolveModule(statement.moduleSpecifier.text, sourceFile.fileName)
          const result = target && this.exportedType(target.resolvedFileName, localName, visited)
          if (result) return result
        } else {
          const localDeclaration = declarations.get(localName)
          if (localDeclaration) return this.collectDeclaration(sourceFile, localDeclaration, visited)
        }
      }
    }
  }

  private isExported(node: ts.Node) {
    return ts.canHaveModifiers(node) &&
      !!ts.getModifiers(node)?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword)
  }

  private collectDeclaration(
    sourceFile: ts.SourceFile,
    declaration: ts.InterfaceDeclaration | ts.TypeAliasDeclaration,
    visited: Set<string>
  ): LocalType {
    const cacheKey = `${normalized(sourceFile.fileName)}#${declaration.name.text}`
    const cached = this.keysCache.get(cacheKey)
    if (cached) return cached
    const keys = new Set<string>()
    const externalKeys = new Set<string>()
    this.keysCache.set(cacheKey, { keys: [], externalKeys: [] })
    if (ts.isInterfaceDeclaration(declaration)) {
      this.collectMembers(declaration.members, keys)
      declaration.heritageClauses?.forEach((clause) =>
        clause.types.forEach((base) => {
          const baseName = this.expressionName(base.expression)
          if (baseName) {
            const result = this.resolveType(sourceFile, baseName, visited)
            result.keys.forEach((item) => keys.add(item))
            result.externalKeys?.forEach((item) => externalKeys.add(item))
          }
        })
      )
    } else {
      const result = this.collectType(sourceFile, declaration.type, visited)
      result.keys.forEach((item) => keys.add(item))
      result.externalKeys?.forEach((item) => externalKeys.add(item))
    }
    const ownKeys = this.declarationKeys(declaration)
    const external = this.isExternalFile(sourceFile.fileName)
    if (external) {
      ownKeys.forEach((key) => externalKeys.add(key))
    }
    const result = {
      keys: [...keys],
      externalKeys: [...externalKeys],
      ownKeys: external ? [] : ownKeys,
    }
    this.keysCache.set(cacheKey, result)
    return result
  }

  private declarationKeys(declaration: ts.InterfaceDeclaration | ts.TypeAliasDeclaration) {
    const keys = new Set<string>()
    if (ts.isInterfaceDeclaration(declaration)) {
      this.collectMembers(declaration.members, keys)
    } else {
      this.collectOwnType(declaration.type, keys)
    }
    return [...keys]
  }

  private collectOwnType(type: ts.TypeNode, keys: Set<string>) {
    if (ts.isTypeLiteralNode(type)) {
      this.collectMembers(type.members, keys)
    } else if (ts.isIntersectionTypeNode(type)) {
      type.types.forEach((item) => {
        if (!ts.isTypeReferenceNode(item)) this.collectOwnType(item, keys)
      })
    } else if (ts.isParenthesizedTypeNode(type) || ts.isTypeOperatorNode(type)) {
      this.collectOwnType(type.type, keys)
    }
  }

  private isExternalFile(filename: string) {
    return /(?:^|[\\/])node_modules(?:[\\/]|$)/i.test(filename)
  }

  private collectMembers(members: ts.NodeArray<ts.TypeElement>, keys: Set<string>) {
    members.forEach((member) => {
      if ((ts.isPropertySignature(member) || ts.isMethodSignature(member)) &&
          member.name && (ts.isIdentifier(member.name) || ts.isStringLiteral(member.name) || ts.isNumericLiteral(member.name))) {
        keys.add(member.name.text)
      }
    })
  }

  private collectType(sourceFile: ts.SourceFile, type: ts.TypeNode, visited: Set<string>): LocalType {
    const keys = new Set<string>()
    const externalKeys = new Set<string>()
    if (ts.isTypeLiteralNode(type)) {
      this.collectMembers(type.members, keys)
    } else if (ts.isIntersectionTypeNode(type)) {
      type.types.forEach((item) => {
        const result = this.collectType(sourceFile, item, visited)
        result.keys.forEach((key) => keys.add(key))
        result.externalKeys?.forEach((key) => externalKeys.add(key))
      })
    } else if (ts.isParenthesizedTypeNode(type) || ts.isTypeOperatorNode(type)) {
      const result = this.collectType(sourceFile, type.type, visited)
      result.keys.forEach((key) => keys.add(key))
      result.externalKeys?.forEach((key) => externalKeys.add(key))
    } else if (ts.isTypeReferenceNode(type)) {
      const name = this.entityName(type.typeName)
      if (name) {
        const result = this.resolveType(sourceFile, name, visited)
        result.keys.forEach((item) => keys.add(item))
        result.externalKeys?.forEach((item) => externalKeys.add(item))
      }
    }
    return { keys: [...keys], externalKeys: [...externalKeys] }
  }

  private entityName(name: ts.EntityName): string {
    return ts.isIdentifier(name) ? name.text : `${this.entityName(name.left)}.${name.right.text}`
  }

  private expressionName(expression: ts.Expression): string | undefined {
    if (ts.isIdentifier(expression)) return expression.text
    if (ts.isPropertyAccessExpression(expression)) {
      const left = this.expressionName(expression.expression)
      return left ? `${left}.${expression.name.text}` : void 0
    }
  }

  private resolveType(sourceFile: ts.SourceFile, name: string, visited: Set<string>): LocalType {
    const key = `${normalized(sourceFile.fileName)}#${name}`
    if (visited.has(key)) return { keys: [] }
    visited.add(key)
    const localName = name.split('.').at(-1) || name
    const declaration = this.localTypes(sourceFile).get(localName)
    if (declaration) return this.collectDeclaration(sourceFile, declaration, visited)
    const imported = this.importedType(sourceFile, name)
    return imported || { keys: [] }
  }

  getImportedTypes(): Record<string, LocalType> {
    const imported: Record<string, LocalType> = {}
    for (const statement of this.sourceFile.statements) {
      if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) continue
      const bindings = statement.importClause?.namedBindings
      if (!bindings || !ts.isNamedImports(bindings)) continue
      const target = this.resolveModule(statement.moduleSpecifier.text, this.filename)
      if (!target) continue
      for (const element of bindings.elements) {
        const keys = this.exportedType(
          target.resolvedFileName,
          element.propertyName?.text || element.name.text,
          new Set<string>()
        )
        if (keys) imported[element.name.text] = keys
      }
    }
    return imported
  }

  setup(path: NodePath<FunctionExpression | ArrowFunctionExpression>) {
    return this.analyze.setup(path)
  }

  collect(path: NodePath<TSInterfaceDeclaration | TSTypeAliasDeclaration>) {
    if (path.isTSInterfaceDeclaration()) {
      const bases = path.node.extends?.map((item) =>
        item.expression.type === 'Identifier' ? item.expression.name : void 0
      ).filter((value): value is string => !!value) || []
      this.collectKeys(
        path,
        path.get('body').get('body'),
        bases.map((base) => this.prefix.valueOf(base))
      )
      return
    }

    const annotation = path.get('typeAnnotation')
    if (Array.isArray(annotation)) return
    if (annotation.isTSTypeLiteral()) {
      this.collectKeys(path, annotation.get('members'))
      return
    }
    if (annotation.isTSIntersectionType()) {
      const keys: string[] = []
      const bases: string[] = []
      annotation.get('types').forEach((type) => {
        if (type.isTSTypeLiteral()) {
          type.get('members').forEach((member) => {
            if (member.isTSPropertySignature() || member.isTSMethodSignature()) {
              const key = member.get('key')
              if (key.isIdentifier()) keys.push(key.node.name)
              else if (key.isStringLiteral()) keys.push(key.node.value)
            }
          })
        } else if (type.isTSTypeReference()) {
          const typeName = type.get('typeName')
          if (typeName.isIdentifier()) bases.push(this.prefix.valueOf(typeName.node.name))
        }
      })
      this.analyze.locals[this.prefix.valueOf(path.node.id.name)] = {
        keys,
        bases,
        ownKeys: [...keys],
      }
      return
    }
    if (annotation.isTSTypeReference()) {
      const typeName = annotation.get('typeName')
      if (typeName.isIdentifier()) {
        this.analyze.locals[this.prefix.valueOf(path.node.id.name)] = {
          keys: [],
          bases: [this.prefix.valueOf(typeName.node.name)],
          ownKeys: [],
        }
      }
    }
  }

  private collectKeys(
    container: NodePath<TSInterfaceDeclaration | TSTypeAliasDeclaration>,
    elements: NodePath<TSTypeElement>[],
    bases?: string[]
  ) {
    const keys: string[] = []
    if (elements.some((element) => {
      if (element.isTSPropertySignature() || element.isTSMethodSignature()) {
        const key = element.get('key')
        if (Array.isArray(key)) return true
        if (key.isIdentifier()) keys.push(key.node.name)
        else if (key.isStringLiteral()) keys.push(key.node.value)
        else return true
      } else {
        return true
      }
    })) return
    this.analyze.locals[this.prefix.valueOf(container.node.id.name)] = {
      keys,
      bases,
      ownKeys: [...keys],
    }
  }
}

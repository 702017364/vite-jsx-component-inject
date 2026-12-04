import ts from 'typescript'
import { dirname, extname, resolve } from 'path'
import { SetupTypeData } from './type-resolver'

const scriptKind = (filename: string) => {
  const extension = extname(filename).toLowerCase()
  if (extension === '.tsx') return ts.ScriptKind.TSX
  if (extension === '.jsx') return ts.ScriptKind.JSX
  if (extension === '.js') return ts.ScriptKind.JS
  return ts.ScriptKind.TS
}

const normalized = (filename: string) => resolve(filename).toLowerCase()

export default class TypeScriptTypeResolver {
  private readonly filename: string
  private readonly source: string
  private readonly sourceFile: ts.SourceFile
  private readonly options: ts.CompilerOptions
  private readonly program: ts.Program
  private readonly checker: ts.TypeChecker
  private readonly jsxImportCtx: string

  constructor(filename: string, source: string, jsxImportCtx: string) {
    this.filename = resolve(filename)
    this.source = source
    this.jsxImportCtx = jsxImportCtx
    this.sourceFile = ts.createSourceFile(
      this.filename,
      source,
      ts.ScriptTarget.Latest,
      true,
      scriptKind(filename)
    )
    this.options = this.readCompilerOptions()
    this.program = this.createProgram()
    this.checker = this.program.getTypeChecker()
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

  private createProgram() {
    const configPath = ts.findConfigFile(dirname(this.filename), ts.sys.fileExists)
    let rootNames = [this.filename]
    if (configPath) {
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
      rootNames = parsed.fileNames
      if (!rootNames.some((name) => normalized(name) === normalized(this.filename))) {
        rootNames.push(this.filename)
      }
    }
    const host = ts.createCompilerHost(this.options)
    const originalGetSourceFile = host.getSourceFile.bind(host)
    host.getSourceFile = (name, languageVersion, onError, shouldCreateNewSourceFile) =>
      normalized(name) === normalized(this.filename)
        ? this.sourceFile
        : originalGetSourceFile(name, languageVersion, onError, shouldCreateNewSourceFile)
    const originalReadFile = host.readFile.bind(host)
    host.readFile = (name) =>
      normalized(name) === normalized(this.filename) ? this.source : originalReadFile(name)
    return ts.createProgram(rootNames, this.options, host)
  }

  getSetupData(setup: { start?: number }): SetupTypeData | undefined {
    const params = this.findParameters(setup.start)
    if (!params?.length) return
    const props = this.checker.getTypeAtLocation(params[0])
    const data: SetupTypeData = {}
    const propsKeys = this.typeKeys(props)
    if (propsKeys.length) data.props = propsKeys
    const ctx = params[1]
    if (ctx?.type && ts.isTypeReferenceNode(ctx.type) &&
        ts.isIdentifier(ctx.type.typeName) &&
        ctx.type.typeName.text === this.jsxImportCtx) {
      const emitsType = ctx.type.typeArguments?.[0]
      if (emitsType) {
        const keys = this.typeKeys(this.checker.getTypeFromTypeNode(emitsType))
        if (keys.length) data.emits = keys
      }
      const slotsType = ctx.type.typeArguments?.[1]
      if (slotsType) {
        const keys = this.typeKeys(this.checker.getTypeFromTypeNode(slotsType))
        if (keys.length) data.slots = keys
      }
    }
    return data
  }

  private findParameters(start?: number) {
    if (start === undefined) return
    let found: ts.NodeArray<ts.ParameterDeclaration> | undefined
    const visit = (node: ts.Node) => {
      if (found) return
      if ((ts.isArrowFunction(node) || ts.isFunctionExpression(node)) &&
          node.getStart(this.sourceFile) === start) {
        found = node.parameters
        return
      }
      ts.forEachChild(node, visit)
    }
    visit(this.sourceFile)
    return found
  }

  private typeKeys(type: ts.Type): string[] {
    if (type.isUnion()) {
      return [...new Set(type.types.flatMap((item) => this.typeKeys(item)))]
    }
    return this.checker.getPropertiesOfType(type)
      .filter((property) => !this.isExternalProperty(property))
      .map((property) => property.getName())
  }

  private isExternalProperty(property: ts.Symbol) {
    const declarations = property.getDeclarations()
    return !!declarations?.length && declarations.every((declaration) =>
      this.program.isSourceFileFromExternalLibrary(declaration.getSourceFile())
    )
  }
}

import { PluginPass } from '@babel/core'
import { NodePath, Visitor } from '@babel/traverse'
import { ExportDeclaration, TSModuleDeclaration } from '@babel/types'
import Middle from './middle'

const createVisitor = (local: Middle): Visitor<PluginPass> => { 
  const ExportNamedDeclaration = (path: NodePath<ExportDeclaration>) => { 
    if (!local.isNext()) return
    const declaration = path.get('declaration')
    const declarations = Array.isArray(declaration)
      ? declaration
      : [declaration]
    declarations.forEach((declaration) => { 
      if (declaration.isTSTypeAliasDeclaration() || declaration.isTSInterfaceDeclaration()) {
        local.collect(declaration)
      } else if (declaration.isTSModuleDeclaration()) { 
        TSModuleDeclaration(declaration)
      }
    })
  }

  const TSModuleDeclaration = (path: NodePath<TSModuleDeclaration>) => { 
    if (!local.isNext()) return
    const id = path.get('id')
    if (!id.isIdentifier()) return
    const { prefix } = local
    prefix.push(id.node.name)
    const block = path.get('body')
    block.isTSModuleBlock() && block.get('body').forEach((path) => {
      path.isExportDeclaration() && ExportNamedDeclaration(path)
    })
    prefix.back()
  }

  return {
    Program: {
      exit() { 
        if (!local.isNext()) return
        local.collectImportedTypes()
        local.flush()
        local.clear()
      },
    },
    CallExpression(path) { 
      local.isNext() && local.queue(path)
    },
    TSTypeAliasDeclaration(path) { 
      local.isNext() && local.collect(path)
    },
    TSInterfaceDeclaration(path) { 
      local.isNext() && local.collect(path)
    },
    TSModuleDeclaration,
    ExportNamedDeclaration,
  }
}

export default createVisitor
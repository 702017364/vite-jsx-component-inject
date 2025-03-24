import { PluginObj } from '@babel/core'
import { declare } from '@babel/helper-plugin-utils'
import { NodePath } from '@babel/traverse'
import { ExportDeclaration, TSModuleDeclaration } from '@babel/types'
import Middle from './middle'
import { capitalize } from './util'

interface Options { 
  /** 
   * 是否自动注入组件名称
   * @default true
   */
  isInjectName?: boolean
  /**
   * 组件名称前缀
   */
  namePrefix?: string
  /**
   * 组件默认名称
   * @default 'Default'
   */
  defaultName?: string
  /**
   * 定义Vue组件时提供类型推导的辅助函数
   * @default ['defineComponent']
   */
  jsxImportDefine?: string[]
  /**
   * 定义辅助函数中ctx的类型
   * @default 'SetupContext'
   */
  jsxImportCtx?: string
}

export default declare<Options, PluginObj>((api, { 
  isInjectName = true,
  jsxImportDefine = ['defineComponent'],
  jsxImportCtx = 'SetupContext',
  namePrefix = '',
  defaultName = 'Default',
} = {}) => { 
  const data = new Middle()

  data.isInjectName = isInjectName
  data.namePrefix = namePrefix && capitalize(namePrefix)
  data.defaultName = capitalize(defaultName)
  data.jsxImportDefine = jsxImportDefine.reduce<Record<string, string>>((caches, value) => (caches[value] = value, caches), {})
  data.jsxImportCtx = jsxImportCtx

  const ExportNamedDeclaration = (path: NodePath<ExportDeclaration>) => { 
    if (!data.isNext()) return
    const declaration = path.get('declaration')
    const declarations = Array.isArray(declaration)
      ? declaration
      : [declaration]
    declarations.forEach((declaration) => { 
      if (declaration.isTSTypeAliasDeclaration() || declaration.isTSInterfaceDeclaration()) {
        data.collect(declaration)
      } else if (declaration.isTSModuleDeclaration()) { 
        TSModuleDeclaration(declaration)
      }
    })
  }

  const TSModuleDeclaration = (path: NodePath<TSModuleDeclaration>) => { 
    if (!data.isNext()) return
    const id = path.get('id')
    if (!id.isIdentifier()) return
    const { prefix } = data
    prefix.push(id.node.name)
    const block = path.get('body')
    block.isTSModuleBlock() && block.get('body').forEach((path) => {
      path.isExportDeclaration() && ExportNamedDeclaration(path)
    })
    prefix.back()
  }

  return {
    pre(file) { 
      data.initializa(file.opts.sourceFileName || void 0)
    },
    visitor: {
      Program: {
        exit() { 
          data.isNext() && data.clear()
        },
      },
      CallExpression(path) { 
        data.isNext() && data.extract(path)
      },
      TSTypeAliasDeclaration(path) { 
        data.isNext() && data.collect(path)
      },
      TSInterfaceDeclaration(path) { 
        data.isNext() && data.collect(path)
      },
      TSModuleDeclaration,
      ExportNamedDeclaration,
    },
  }
})
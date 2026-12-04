import { PluginObject } from '@babel/core'
import { declare } from '@babel/helper-plugin-utils'
import Middle from './middle'
import { capitalize } from './util'
import createVisitor from './visitor'

type TypeResolutionMode = 'ast' | 'typescript'

interface Options extends PluginObject { 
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
  /**
   * Props/emits 类型解析方式
   * @default 'ast'
   */
  typeResolution?: TypeResolutionMode
}

export default declare<{}, Options>((_api, {
  isInjectName = true,
  jsxImportDefine = ['defineComponent'],
  jsxImportCtx = 'SetupContext',
  namePrefix = '',
  defaultName = 'Default',
  typeResolution = 'ast',
} = {}) => { 
  const data = new Middle()

  data.isInjectName = isInjectName
  data.namePrefix = namePrefix && capitalize(namePrefix)
  data.defaultName = capitalize(defaultName)
  data.jsxImportDefine = jsxImportDefine.reduce<Record<string, string>>((caches, value) => (caches[value] = value, caches), {})
  data.jsxImportCtx = jsxImportCtx
  data.typeResolution = typeResolution

  return {
    pre(file) { 
      data.initializa(
        file.opts.sourceFileName || file.opts.filename || void 0,
        file.code,
        typeResolution
      )
    },
    visitor: createVisitor(data),
  }
})
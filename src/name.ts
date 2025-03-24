import { NodePath } from '@babel/traverse'
import { CallExpression } from '@babel/types'
import { parse } from 'path'
import { toCamelCase } from './util'

const re_sep = /[\//]+/g

export default class Name { 
  filename?: string

  namePrefix = ''

  defaultName = ''

  call?: NodePath<CallExpression>

  private generateByFilename() { 
      const { filename, namePrefix } = this
      const defaultName = namePrefix + this.defaultName
      if (!filename) return defaultName
      const data = parse(filename)
      let name: string
      if (data.name === 'index') {
        const value = data.dir.split(re_sep).at(-1)
        if (value) {
          name = namePrefix + toCamelCase(value)
        } else { 
          name = defaultName
        }
      } else { 
        name = namePrefix + toCamelCase(data.name)
      }
      return name
    }

  generate() { 
    const { call } = this
    if (!call) return this.generateByFilename()
    const parent = call.parentPath
    if (parent && parent.isVariableDeclarator()) { 
      const id = parent.get('id')
      if (id.isIdentifier()) { 
        return id.node.name
      }
    }
    return this.generateByFilename()
  }

  clear() { 
    this.call = void 0
  }
}
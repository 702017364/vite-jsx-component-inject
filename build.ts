import { build } from 'esbuild'
import { rimrafSync } from 'rimraf'
import { createProgram, ModuleKind, ModuleResolutionKind } from 'typescript'
import { dependencies, devDependencies } from './package.json'

const external: string[] = [
  'path',
]
for (const key in dependencies) { 
  external.push(key)
}
for (const key in devDependencies) { 
  external.push(key)
}

const entryPoints: string[] = ['./src/index.ts']

const outDir = 'dist'

rimrafSync(outDir)

build({
  entryPoints,
  bundle: true,
  external,
  format: 'cjs',
  platform: 'node',
  outfile: outDir + '/index.cjs',
})

build({
  entryPoints,
  bundle: true,
  external,
  format: 'esm',
  platform: 'node',
  outfile: outDir + '/index.mjs',
})

createProgram(entryPoints, {
  emitDeclarationOnly: true,
  declaration: true,
  declarationDir: outDir,
  composite: true,
  moduleResolution: ModuleResolutionKind.Classic,
  module: ModuleKind.AMD,
}).emit()
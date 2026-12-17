import { posix } from '@chainner/node-path'
import * as Schema from 'effect/Schema'
import { ProjectFilePath } from '@src/lib/workspaces/scope'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'

export interface Part {
  source: string
  entry: string
  capturedAt: Date
  files: { path: string; data: Blob }[]
}

export const partExtension = /\.(kcl|step|stp)$/i

export function readImports(wasm: ModuleType) {
  return async (data: Blob) => {
    const { parse } = await import('@src/lang/wasm')
    const result = parse(await data.text(), wasm)
    if (
      result instanceof Error ||
      !result.program ||
      result.errors.length ||
      !result.program.body.length
    )
      return new Error(
        'Fix the KCL syntax or choose a nonempty model before submitting.'
      )
    const paths: string[] = []
    const { traverse } = await import('@src/lang/queryAst')
    traverse(result.program, {
      enter(node) {
        if (node.type !== 'ImportStatement') return
        if (node.path.type === 'Kcl') paths.push(node.path.filename)
        if (node.path.type === 'Foreign') paths.push(node.path.path)
      },
    })
    return paths
  }
}

// Resolve just the selected part's dependencies, never an entire project directory.
export async function capturePart(
  source: string,
  entry: string,
  read: (path: string) => Promise<Blob | undefined>,
  imports: (data: Blob) => Promise<string[] | Error>
): Promise<Part | Error> {
  const paths = new Set([entry])
  const files: Part['files'] = []
  for (const path of paths) {
    if (
      !Schema.is(ProjectFilePath)(path) ||
      /(^|\/)\.|["\r\n]/.test(path) ||
      !partExtension.test(path)
    )
      return new Error(
        'Choose a STEP, STP or KCL model with imports inside the project. You can also export the part as STEP.'
      )
    const data = await read(path)
    if (!data)
      return new Error(
        'Missing ' +
          path +
          '. Open the project to include its imports, or drop an exported STEP file.'
      )
    if (!data.size) return new Error(path + ' is empty.')
    files.push({ path, data })
    if (!/\.kcl$/i.test(path)) continue
    const dependencies = await imports(data)
    if (dependencies instanceof Error) return dependencies
    for (const name of dependencies) {
      if (posix.isAbsolute(name) || name.includes('\\'))
        return new Error('Imports must be relative to this project.')
      paths.add(posix.join(posix.dirname(path), name))
    }
  }
  // Factory opens main.kcl or the first KCL file in byte order. Preserve
  // the selected entry and relative imports in the copy sent to Factory.
  if (
    entry !== 'main.kcl' &&
    files.slice(1).some(({ path }) => /\.kcl$/i.test(path))
  ) {
    const directory = posix.dirname(entry)
    const imports = files.slice(1).map(({ path, data }) => ({
      path: posix.relative(directory, path),
      data,
    }))
    if (
      imports.some(
        ({ path }) =>
          path.startsWith('../') || path.toLowerCase() === 'main.kcl'
      )
    )
      return new Error(
        'This model imports files outside its folder or another main.kcl. Export it as STEP instead.'
      )
    return {
      source,
      entry,
      files: [{ path: 'main.kcl', data: files[0].data }, ...imports],
      capturedAt: new Date(),
    }
  }
  return { source, entry, files, capturedAt: new Date() }
}

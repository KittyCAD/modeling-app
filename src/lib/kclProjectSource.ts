import type { ImportPath } from '@rust/kcl-lib/bindings/ImportPath'
import type { KclProject } from '@rust/kcl-lib/bindings/ModelingCmd'
import type RustContext from '@src/lib/rustContext'
import type { ModelingResults } from '@src/lib/kcl/execution/results'
import { traverse } from '@src/lang/queryAst'
import { parse, resultIsOk } from '@src/lang/wasm'
import { FILE_EXT, PROJECT_ENTRYPOINT } from '@src/lib/constants'
import fsZds from '@src/lib/fs-zds'
import { getRelativePathIfContained, toWebSafePath } from '@src/lib/paths'
import { isErr } from '@src/lib/trap'

export interface ProjectSource extends Pick<ModelingResults, 'code' | 'path'> {
  project: { peek(): { path: string } | undefined }
  rustContext: Pick<RustContext, 'projectSourceFiles' | 'wasmInstancePromise'>
}

export async function gatherKclProjectSource(
  source: ProjectSource
): Promise<KclProject> {
  const projectPath = source.project.peek()?.path
  const relativePath = (path: string) => {
    const relative =
      projectPath && getRelativePathIfContained(projectPath, path)
    return relative ? toWebSafePath(relative) : undefined
  }
  const entrypoint = projectPath
    ? relativePath(source.path)
    : PROJECT_ENTRYPOINT
  if (!entrypoint?.endsWith(FILE_EXT)) {
    return Promise.reject(
      new Error('Open a KCL file in the project to export.')
    )
  }

  const entrypointSource = source.code
  const { rustContext } = source
  const projectFiles = rustContext.projectSourceFiles
  const instance = await rustContext.wasmInstancePromise
  const sources = new Map<string, string>()
  for (const { path, text } of projectFiles) {
    const name = relativePath(path)
    if (name) sources.set(name, text)
  }
  sources.set(entrypoint, entrypointSource)

  const encoder = new TextEncoder()
  const files: KclProject['files'] = []
  const dependencies = new Set([entrypoint])
  for (const path of dependencies) {
    const source = sources.get(path)
    if (source === undefined) {
      return Promise.reject(
        new Error(`KCL source file ${path} is missing from the project.`)
      )
    }
    const parsed = parse(source, instance)
    if (isErr(parsed)) return Promise.reject(parsed)
    if (!resultIsOk(parsed)) {
      return Promise.reject(
        new Error(parsed.errors[0]?.message ?? `Unable to parse ${path}.`)
      )
    }
    files.push({ path, contents: Array.from(encoder.encode(source)) })
    const imports: ImportPath[] = []
    traverse(parsed.program, {
      enter(node) {
        if (node.type === 'ImportStatement') imports.push(node.path)
      },
    })
    for (const dependency of imports) {
      if (dependency.type === 'Std') continue
      const name =
        projectPath && dependency.type === 'Kcl'
          ? relativePath(
              fsZds.resolve(
                projectPath,
                fsZds.dirname(path),
                dependency.filename
              )
            )
          : undefined
      if (!name?.endsWith(FILE_EXT)) {
        return Promise.reject(
          new Error('SolidWorks export supports KCL files inside this project.')
        )
      }
      dependencies.add(name)
    }
  }
  return { entrypoint, files }
}

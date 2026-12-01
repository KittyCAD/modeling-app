import type { KclProject } from '@rust/kcl-lib/bindings/ModelingCmd'
import type { KclManager } from '@src/lang/KclManager'
import { FILE_EXT, PROJECT_ENTRYPOINT } from '@src/lib/constants'
import { getRelativePathIfContained, toWebSafePath } from '@src/lib/paths'

export async function gatherKclProjectSource(
  kclManager: KclManager
): Promise<KclProject> {
  const projectPath = kclManager.systemDeps.project.peek()?.path
  const relativePath = (path: string) => {
    const relative =
      projectPath && getRelativePathIfContained(projectPath, path)
    return relative ? toWebSafePath(relative) : undefined
  }
  const entrypoint = projectPath
    ? relativePath(kclManager.path)
    : PROJECT_ENTRYPOINT
  if (!entrypoint?.endsWith(FILE_EXT)) {
    return Promise.reject(
      new Error('Open a KCL file in the project to export.')
    )
  }

  const sources = new Map([[entrypoint, kclManager.code]])
  const imports = Object.entries(kclManager.execState.filenames).flatMap(
    ([id, module]) =>
      id !== '0' && module?.type === 'Local' ? [module.value] : []
  )
  const projectFiles = new Map<string, string>(
    imports.length > 0 && kclManager.rustContext.hasOpenedProject
      ? (await kclManager.rustContext.getProjectState()).map(
          ({ path, text }) => [path, text]
        )
      : []
  )
  for (const path of imports) {
    const name = relativePath(path)
    if (name === entrypoint) continue
    if (!name?.endsWith(FILE_EXT)) {
      return Promise.reject(
        new Error('SolidWorks export supports KCL files inside this project.')
      )
    }
    const source = kclManager.getPendingFileCode(path) ?? projectFiles.get(path)
    if (source === undefined) {
      return Promise.reject(
        new Error(`KCL source file ${name} is missing from the project.`)
      )
    }
    sources.set(name, source)
  }
  const encoder = new TextEncoder()
  return {
    entrypoint,
    files: Array.from(sources, ([path, source]) => ({
      path,
      contents: Array.from(encoder.encode(source)),
    })),
  }
}

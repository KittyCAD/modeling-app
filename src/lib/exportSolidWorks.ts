import type { KclProject } from '@rust/kcl-lib/bindings/ModelingCmd'
import type { KclManager } from '@src/lang/KclManager'
import { FILE_EXT, PROJECT_ENTRYPOINT } from '@src/lib/constants'
import { getRelativePathIfContained, toWebSafePath } from '@src/lib/paths'

export async function gatherSolidWorksSources(
  kclManager: KclManager
): Promise<KclProject> {
  const { project, projectSession, textFileIO } = kclManager.systemDeps
  const projectPath = project.peek()?.path
  const currentProject = projectSession?.getProject()
  const openProject =
    currentProject?.path === projectPath ? currentProject : undefined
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

  const files = new Map([[entrypoint, kclManager.code]])
  await Promise.all(
    Object.entries(kclManager.execState.filenames).map(
      async ([moduleId, module]) => {
        if (moduleId === '0' || module?.type !== 'Local') return
        const path = module.value
        const name = relativePath(path)
        if (name === entrypoint) return
        if (!name?.endsWith(FILE_EXT)) {
          return Promise.reject(
            new Error(
              'SolidWorks export supports KCL files inside this project.'
            )
          )
        }
        const contents =
          kclManager.getPendingFileCode(path) ??
          openProject?.findEditor(path)?.[1].code ??
          (await textFileIO.read(path))
        files.set(name, contents)
      }
    )
  )

  const encoder = new TextEncoder()
  return {
    entrypoint,
    files: Array.from(files, ([path, source]) => ({
      path,
      contents: Array.from(encoder.encode(source)),
    })),
  }
}

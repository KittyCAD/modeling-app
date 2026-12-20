import type { CloudStorageService } from '@src/lib/cloudProjects/registry/contract'
import type { EditorsService } from '@src/lib/editors/registry/contract'
import { readEditorText } from '@src/lib/editors/textSource'
import { toProjectRelativePath } from '@src/lib/paths'
import type { ProjectLibrarySetting } from '@src/lib/projectLibraries'
import type {
  ProjectSessionService,
  OpenProjectSession,
} from '@src/lib/projectSession/next/contract'
import { readWorkingProject } from '@src/lib/projectSession/next/readWorkingProject'
import { projectRouteFile } from '@src/lib/projectSession/next/routeEditor'
import type { Project } from '@src/lib/projectSession/next/types'
import { trap } from '@src/lib/trap'
import type { Arrangement } from '@src/lib/workspaces/layout'
import { pinProject } from '@src/lib/workspaces/pinProject'
import {
  projectWorkspaceHref,
  type createWorkspaceTabs,
  type recentProjectHref,
} from '@src/lib/workspaces/tabs'
import type { FileOperationsRegistryService } from '@src/registry/contracts/fileOperations'

export interface ProjectInputs {
  projects?: ProjectSessionService
  files?: FileOperationsRegistryService
  editors?: EditorsService
  cloud?: CloudStorageService
  libraries: readonly ProjectLibrarySetting[]
}

/** Projects and Project Files replace the same source. Only the latest selection may publish. */
export function createProjectPicker(
  tabs: ReturnType<typeof createWorkspaceTabs>,
  inputs?: () => ProjectInputs
) {
  let pending: AbortController | undefined
  return async function pick(
    arrangement: Arrangement,
    entry: Parameters<typeof recentProjectHref>[0],
    openTab: (href: string) => void
  ) {
    const { projects, files, cloud, editors, libraries = [] } = inputs?.() ?? {}
    if (!projects || !files || !editors)
      return void trap(new Error('Project services are unavailable'))
    const source = entry.localProjectPath
      ? { type: 'local' as const, path: entry.localProjectPath }
      : entry.remoteProjectId && cloud
        ? { type: 'cloud' as const, projectId: entry.remoteProjectId, cloud }
        : undefined
    if (!source) return void trap(new Error('The project is unavailable'))
    const select = async (opening?: OpenProjectSession, path?: string) => {
      pending?.abort()
      const request = new AbortController()
      pending = request
      const { signal } = request
      const current = () => {
        const live = inputs?.()
        return (
          !signal.aborted &&
          !opening?.signal.aborted &&
          arrangement.followsSelection.peek() &&
          tabs.selection.peek()?.arrangement === arrangement &&
          live?.projects === projects &&
          live.files === files &&
          live.editors === editors &&
          (source.type === 'local' || live.cloud === cloud)
        )
      }
      try {
        const project: Project | undefined =
          opening?.project.peek() ??
          (await readWorkingProject(source, files, libraries, signal, current))
        if (!project || !current()) return
        const target = projectRouteFile(
          {
            file: path
              ? toProjectRelativePath(project.contents.path, path)
              : null,
            workspace: null,
          },
          project
        )
        if (target instanceof Error) return void trap(target)
        const text = target && readEditorText(await files.readFile(target.path))
        if (!current()) return
        const error = pinProject(arrangement, projects, project, {
          openFile: (next, owner, newTab) => {
            if (!newTab) return void select(owner, next)
            const project =
              source.type === 'local'
                ? { kind: 'local' as const, path: source.path }
                : { kind: 'cloud' as const, id: source.projectId }
            openTab(
              projectWorkspaceHref({
                scope: 'file',
                file: {
                  project,
                  path: toProjectRelativePath(
                    owner.project.peek().contents.path,
                    next
                  ),
                },
              })
            )
          },
          file:
            target && typeof text === 'string'
              ? { editors, src: target.path, contents: text }
              : undefined,
        })
        if (error) trap(error)
        if (text instanceof Error) trap(text)
      } catch (error) {
        if (current())
          trap(
            error instanceof Error
              ? error
              : new Error('Unable to open this project')
          )
      } finally {
        if (pending === request) pending = undefined
      }
    }
    await select()
  }
}

import { useSignals } from '@preact/signals-react/runtime'
import { useMemo } from 'react'
import { GuideBrowser } from '@src/lib/assemblyInstructions/GuideBrowser'
import type { GuideSources } from '@src/lib/assemblyInstructions/markdownGuide'
import type { CloudStorageService } from '@src/lib/cloudProjects/registry/contract'
import type { EditorsService } from '@src/lib/editors/registry/contract'
import { assertProjectPathWithoutSymlinks } from '@src/lib/fileSystem/projectPath'
import type { PageEngine } from '@src/lib/javascriptPages/engine'
import { getRelativePathIfContained } from '@src/lib/paths'
import type {
  ProjectSessionService,
  ProjectSourcesService,
} from '@src/lib/projectSession/next/contract'
import { projectKey } from '@src/lib/workspaces/projectDefinitions'
import type { ProjectAreaProps } from '@src/lib/workspaces/registry/contract'
import type { FileOperationsRegistryService } from '@src/registry/contracts/fileOperations'

export default function WorkspaceGuideArea({
  opening,
  engine,
  projects,
  editors,
  storage,
  operations,
  cloud,
}: ProjectAreaProps & {
  engine: PageEngine
  projects?: ProjectSessionService
  editors?: Pick<EditorsService, 'editors' | 'openingFor'>
  storage: ProjectSourcesService
  operations?: Pick<
    FileOperationsRegistryService,
    'exists' | 'stat' | 'readDirectory'
  >
  cloud?: Pick<CloudStorageService, 'checkForUpdates'>
}) {
  useSignals()
  const project = opening.project.value
  const root = project.contents.path
  const sources = useMemo(
    (): GuideSources => ({
      projectRoot: root,
      async read(path, signal) {
        signal.throwIfAborted()
        opening.signal.throwIfAborted()
        const relative = getRelativePathIfContained(root, path)
        if (!relative)
          return Promise.reject(
            new Error('The guide must read files from its project.')
          )
        if (operations)
          await assertProjectPathWithoutSymlinks(operations, root, path)
        signal.throwIfAborted()
        opening.signal.throwIfAborted()
        const buffer = editors?.editors
          .peek()
          .find(
            (e) => editors.openingFor(e) === opening && e.src.peek() === path
          )
        return buffer
          ? new TextEncoder().encode(buffer.contents.peek())
          : opening.files.readBytes(relative)
      },
      capture: (request) =>
        projects?.currentSession.peek() === opening && !opening.signal.aborted
          ? storage.capture(request)
          : Promise.resolve(new Error('The guide project has changed.')),
    }),
    [root, opening, storage, projects, editors, operations]
  )

  const sync = async (signal: AbortSignal) => {
    const current = () =>
      !signal.aborted &&
      !opening.signal.aborted &&
      projects?.currentSession.peek() === opening
    if (current() && project.storage && cloud)
      await cloud.checkForUpdates(project.storage.projectId, current)
    if (!current())
      return Promise.reject(new Error('The guide project has changed.'))
  }
  return (
    <GuideBrowser
      key={projectKey(opening)}
      entries={project.contents.children}
      sources={sources}
      revision={storage.revision.value}
      engine={engine}
      operations={projects && operations}
      sync={sync}
    />
  )
}

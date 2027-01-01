import { deferOperation } from '@src/lib/commands/operation'
import type { ReadonlySignal } from '@preact/signals-core'
import { isArray } from '@src/lib/utils'
import { createAddFileToProjectCommand } from '@src/lib/projectSession/addFileToProject'
import type { ActiveWorkspace } from '@src/lib/workspaces/tabs'
import fsZds from '@src/lib/fs-zds'
import { isDesktop } from '@src/lib/isDesktop'
import { downloadKclSample } from '@src/lib/kclSamples'
import type {
  OpenProjectSession,
  ProjectSessionService,
} from '@src/lib/projectSession/next/contract'
import { getProjectContents } from '@src/lib/projectSession/next/utils'
import type {
  FileOperationsRegistryService,
  ProjectOperationsService,
} from '@src/registry/contracts/fileOperations'

/** Import writes remain bound to this session; completion cannot open files in a replacement project. */
export function createSessionImportCommand(
  session: OpenProjectSession,
  deps: {
    projectCommandsHidden?: ReadonlySignal<boolean>
    projects: ProjectSessionService
    destination: () => Pick<ActiveWorkspace, 'tabId' | 'openFile'> | undefined
    files: FileOperationsRegistryService
    operations: Pick<ProjectOperationsService, 'writeFiles'>
  }
) {
  const project = session.project.peek()
  const root = project.contents.path
  const canImport = () =>
    session.project.value.metadata.readWriteAccess &&
    !deps.projectCommandsHidden?.value
  return createAddFileToProjectCommand({
    isAvailable: canImport,
    operation: deferOperation(async (data) => {
      if (session.signal.aborted) return new Error('The project is closed.')
      if (!canImport()) return new Error('Project is read-only')
      const destination = deps.destination()
      let imported: { path: string; contents: Uint8Array }[]
      let entrypoint: string | undefined
      if (data?.source === 'kcl-samples' && typeof data.sample === 'string') {
        const { requestedProjectName, initialProject } =
          await downloadKclSample(data.sample, {
            assetUrlPrefix: isDesktop() ? '.' : '',
          })
        session.signal.throwIfAborted()
        if (!canImport()) return new Error('Project is read-only')
        const folder = await deps.files.createUniqueDirectory(
          root,
          requestedProjectName
        )
        imported = initialProject.files.map((file) => ({
          path: fsZds.relative(
            root,
            fsZds.join(folder, file.requestedFileName)
          ),
          contents: file.requestedData,
        }))
        entrypoint = fsZds.join(folder, initialProject.entrypointFilePath)
      } else if (data?.source === 'local') {
        const file = isArray(data.files) ? data.files[0] : data.files
        if (!(typeof file === 'string' || file instanceof File))
          return new Error('Choose a file to import.')
        const contents =
          file instanceof File
            ? new Uint8Array(await file.arrayBuffer())
            : await deps.files.readFile(file)
        imported = [
          {
            path: file instanceof File ? file.name : fsZds.basename(file),
            contents,
          },
        ]
      } else return new Error('Choose a file or sample to import.')
      session.signal.throwIfAborted()
      if (!canImport()) return new Error('Project is read-only')
      const paths = await deps.operations.writeFiles(root, imported)
      if (
        session.signal.aborted ||
        deps.projects.currentSession.peek() !== session
      )
        return
      const contents = await getProjectContents(
        deps.files,
        root,
        session.signal
      )
      if (session.signal.aborted) return
      const updated = deps.projects.updateProject(session, {
        ...session.project.peek(),
        contents,
      })
      if (updated instanceof Error) return updated
      const source = entrypoint
        ? paths.find((path) => path === entrypoint)
        : paths.find((path) => path.toLowerCase().endsWith('.kcl'))
      // The file belongs to this project even if another Tab became active
      // during the write. Only the originating Tab should navigate.
      if (
        source &&
        destination &&
        deps.destination()?.tabId === destination.tabId
      )
        destination.openFile?.(source)
    }),
  })
}

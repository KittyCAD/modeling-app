import { isArray } from '@src/lib/utils'
import { createAddFileToProjectCommand } from '@src/lib/commandBarConfigs/addFileToProject'
import { loadProjectEditor } from '@src/lib/editors/loadProjectEditor'
import type { EditorsService } from '@src/lib/editors/registry/contract'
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
    projects: ProjectSessionService
    editors: EditorsService
    files: FileOperationsRegistryService
    operations: Pick<ProjectOperationsService, 'writeFiles'>
  }
) {
  const project = session.project.peek()
  const root = project.contents.path
  const command = createAddFileToProjectCommand({
    isAvailable: () => session.project.value.metadata.readWriteAccess,
    currentProjectName: () => project.contents.name,
    projectOptions: () => [
      {
        name: project.metadata.title,
        value: project.contents.name,
        isCurrent: true,
      },
    ],
    onSubmit: async (data) => {
      if (session.signal.aborted) return new Error('The project is closed.')
      if (!project.metadata.readWriteAccess)
        return new Error('Project is read-only')
      let imported: { path: string; contents: Uint8Array }[]
      let entrypoint: string | undefined
      if (data?.source === 'kcl-samples' && typeof data.sample === 'string') {
        const { requestedProjectName, initialProject } =
          await downloadKclSample(data.sample, {
            assetUrlPrefix: isDesktop() ? '.' : '',
          })
        session.signal.throwIfAborted()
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
      if (!source) return
      const editor = await loadProjectEditor(
        source,
        deps.editors,
        () => deps.projects,
        () => deps.files,
        { signal: session.signal, reuseExisting: true }
      )
      if (editor instanceof Error) return editor
      if (
        !session.signal.aborted &&
        deps.projects.currentSession.peek() === session
      ) {
        const view = deps.editors.createView(editor)
        if (view instanceof Error) return view
      }
    },
  })
  // The menu already chose its destination. Retain the shared source/file/sample
  // fields, but do not offer the legacy library's project picker here.
  if (command.args)
    for (const key of ['method', 'projectName', 'newProjectName'])
      delete command.args[key]
  command.description =
    'Add a KCL file, Zoo sample, or 3D model to this project.'
  return command
}

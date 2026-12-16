import { modelExtension, modelFiles } from '@src/lib/modelImport'
import { getProjectDirectoryNameFromTitle } from '@src/lib/projectName'
import { isArray } from '@src/lib/utils'
import { createAddFileToProjectCommand } from '@src/lib/projectSession/addFileToProject'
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
  return createAddFileToProjectCommand({
    isAvailable: () => session.project.value.metadata.readWriteAccess,
    onSubmit: async (data) => {
      if (session.signal.aborted) return new Error('The project is closed.')
      if (!session.project.peek().metadata.readWriteAccess)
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
        const name = file instanceof File ? file.name : fsZds.basename(file)
        const extension = modelExtension(name)
        if (extension) {
          session.signal.throwIfAborted()
          if (!session.project.peek().metadata.readWriteAccess)
            return new Error('Project is read-only')
          const folder = await deps.files.createUniqueDirectory(
            root,
            getProjectDirectoryNameFromTitle(
              fsZds.basename(name, fsZds.extname(name)),
              'model'
            )
          )
          imported = modelFiles(extension, new Uint8Array(contents)).map(
            ({ relativePath, data }) => ({
              path: fsZds.relative(root, fsZds.join(folder, relativePath)),
              contents: data,
            })
          )
          entrypoint = fsZds.join(folder, 'main.kcl')
        } else imported = [{ path: name, contents }]
      } else return new Error('Choose a file or sample to import.')
      session.signal.throwIfAborted()
      if (!session.project.peek().metadata.readWriteAccess)
        return new Error('Project is read-only')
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
        const view = deps.editors.createAreaGroup(editor)
        if (view instanceof Error) return view
      }
    },
  })
}

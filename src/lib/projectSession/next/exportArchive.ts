import { reportRejection } from '@src/lib/trap'
import toast from 'react-hot-toast'
import { isPathNotFoundError } from '@src/lib/desktop'
import {
  EXPORT_TOAST_MESSAGES,
  PROJECT_SETTINGS_FILE_NAME,
} from '@src/lib/constants'
import type { Editor, EditorsService } from '@src/lib/editors/registry/contract'
import fsZds from '@src/lib/fs-zds'
import { getRelativePathIfContained } from '@src/lib/paths'
import { createProjectZipFromEntries } from '@src/lib/projectSession/archive'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import { walkProjectFiles } from '@src/lib/projectSession/projectFiles'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import type { FileOperationsRegistryService } from '@src/registry/contracts/fileOperations'

/** Capture all open working documents before storage reads; the archive never consults the next selected project. */
export async function createSessionArchive(
  session: OpenProjectSession,
  editors: readonly Editor[],
  files: FileOperationsRegistryService,
  wasm: Promise<ModuleType>
) {
  session.signal.throwIfAborted()
  const project = session.project.peek()
  const root = project.contents.path
  const buffers = new Map<string, string>()
  for (const editor of editors) {
    const src = editor.src.peek()
    const relative = src && getRelativePathIfContained(root, src)
    if (relative)
      buffers.set(relative.replaceAll('\\', '/'), editor.contents.peek())
  }
  const entries = new Map<string, Uint8Array>()
  const readEntry = async (path: string, relative: string) => {
    const workingText = buffers.get(relative)
    let bytes: Uint8Array
    try {
      bytes = await files.readFile(path)
    } catch (error) {
      if (workingText !== undefined && isPathNotFoundError(error))
        return new TextEncoder().encode(workingText)
      return Promise.reject(error)
    }
    // Code views decode every file as text. An untouched binary file must keep
    // its original bytes, including bytes represented by replacement characters.
    if (
      workingText === undefined ||
      workingText === new TextDecoder().decode(bytes)
    )
      return bytes
    try {
      new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    } catch {
      return Promise.reject(
        new Error(`Cannot export text edits to non-UTF-8 file: ${relative}`)
      )
    }
    return new TextEncoder().encode(workingText)
  }
  await walkProjectFiles(files, root, async (path, relative) => {
    session.signal.throwIfAborted()
    entries.set(relative, await readEntry(path, relative))
  })
  // Include open working files absent from the walk, such as newly named
  // buffers. Read existing ignored files too, so their bytes follow the same rule.
  for (const relative of buffers.keys()) {
    session.signal.throwIfAborted()
    if (!entries.has(relative))
      entries.set(
        relative,
        await readEntry(fsZds.join(root, relative), relative)
      )
  }
  session.signal.throwIfAborted()
  if (!entries.has(PROJECT_SETTINGS_FILE_NAME)) {
    const { getProjectTomlContents } = await import('@src/lib/projectToml')
    const contents = await getProjectTomlContents({
      fileOperations: files,
      projectPath: root,
      wasmInstance: await wasm,
      defaultFilePath: project.metadata.defaultFile
        ? fsZds.join(root, project.metadata.defaultFile)
        : undefined,
      defaultFileFallback: 'main.kcl',
      readExistingFile: false,
    })
    if (contents instanceof Error) return contents
    entries.set(PROJECT_SETTINGS_FILE_NAME, new TextEncoder().encode(contents))
  }
  session.signal.throwIfAborted()
  return createProjectZipFromEntries(
    project.metadata.title,
    [...entries].map(([relativePath, data]) => ({
      relativePath: relativePath.replaceAll('\\', '/'),
      data,
    }))
  )
}

/** Both the command palette and Project Files supply the opening they represent. */
export async function exportProjectArchive(
  session: OpenProjectSession,
  editors: EditorsService,
  files: FileOperationsRegistryService,
  wasm: Promise<ModuleType>
) {
  if (session.signal.aborted) return new Error('The project is closed.')
  const toastId = toast.loading(EXPORT_TOAST_MESSAGES.START)
  try {
    const archive = await createSessionArchive(
      session,
      editors.editors
        .peek()
        .filter((editor) => editors.openingFor(editor) === session),
      files,
      wasm
    )
    if (session.signal.aborted) {
      toast.dismiss(toastId)
      return
    }
    if (archive instanceof Error) {
      toast.error(archive.message, { id: toastId })
      return archive
    }
    const { exportSave } = await import('@src/lib/exportSave')
    if (session.signal.aborted) {
      toast.dismiss(toastId)
      return
    }
    await exportSave({
      fileOperations: files,
      files: [
        {
          name: archive.fileName,
          contents: new Uint8Array(archive.contents),
        },
      ],
      fileName: archive.fileName,
      toastId,
    })
  } catch (error) {
    if (session.signal.aborted) {
      toast.dismiss(toastId)
      return
    }
    toast.error(
      error instanceof Error ? error.message : 'Unable to export project',
      { id: toastId }
    )
    reportRejection(error)
  }
}

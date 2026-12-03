import { PROJECT_SETTINGS_FILE_NAME } from '@src/lib/constants'
import type { Editor } from '@src/lib/editors/registry/contract'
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
  const buffers = new Map<string, Uint8Array>()
  for (const editor of editors) {
    const src = editor.src.peek()
    const relative = src && getRelativePathIfContained(root, src)
    if (relative)
      buffers.set(
        relative.replaceAll('\\', '/'),
        new TextEncoder().encode(editor.contents.peek())
      )
  }
  const entries = new Map<string, Uint8Array>(buffers)
  await walkProjectFiles(files, root, async (path, relative) => {
    session.signal.throwIfAborted()
    if (!entries.has(relative))
      entries.set(relative, await files.readFile(path))
  })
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

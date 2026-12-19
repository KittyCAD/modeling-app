import { getActiveTextFileDraft } from '@src/lib/activeTextFile'
import { assertProjectPathWithoutSymlinks } from '@src/lib/fileSystem/projectPath'
import type { FileEntry } from '@src/lib/project'
import type { ZDSProject } from '@src/lib/projectSession/project'
import type { ProjectSourcesService } from '@src/lib/projectSession/next/contract'
import type { FileOperationsRegistryService } from '@src/registry/contracts/fileOperations'

import { currentAssemblyGeometry } from '@src/lib/javascriptPages/currentAssembly'

export function projectPageSources(
  project: ZDSProject,
  files: FileEntry[],
  operations: FileOperationsRegistryService
) {
  const read = async (path: string, signal: AbortSignal) => {
    signal.throwIfAborted()
    await assertProjectPathWithoutSymlinks(operations, project.path, path)
    const editor = project.executingEditor.peek()
    const text =
      getActiveTextFileDraft(path) ??
      (editor?.path === path
        ? editor.code
        : editor?.getPendingFileCode(path)) ??
      project.findEditor(path)?.[1].code
    return text === undefined
      ? operations.readFile(path)
      : new TextEncoder().encode(text)
  }
  const capture: ProjectSourcesService['capture'] = async ({
    document,
    unnamedPath,
    include,
    signal,
  }) => {
    const manifest = document.src ?? unnamedPath
    const result = new Map<string, Uint8Array>([
      [manifest, new TextEncoder().encode(document.contents)],
    ])
    for (const { path } of files) {
      if (path !== manifest && (!include || (await include(path))))
        result.set(path, await read(path, signal))
    }
    return { src: manifest, files: result }
  }
  return {
    read,
    capture,
    projectRoot: project.path,
    currentAssembly: (entry: string, signal: AbortSignal) =>
      currentAssemblyGeometry(
        () => project.executingEditor.peek(),
        entry,
        read,
        signal
      ),
  }
}

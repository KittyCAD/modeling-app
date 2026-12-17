import type { Editor } from '@src/lib/editors/registry/contract'
import type { FileReadOperations } from '@src/lib/fileSystem/workerBridge'
import { getContainedRelativePath } from '@src/lib/fileSystem/pathContainment'
import fsZds from '@src/lib/fs-zds'
import type { FileEntry } from '@src/lib/project'

/** Each opening has a unique lifetime and a file tree that may change while it stays open. */
export interface LanguageProject {
  signal: AbortSignal
  root: () => FileEntry
  readBytes: (path: string) => Promise<Uint8Array>
}

/** Imports resolve against the opening that started this worker, including unsaved text. */
export function projectReads(
  opening: LanguageProject,
  editors: Set<Editor>
): FileReadOperations {
  const find = (path: string) => {
    const visit = (entry: FileEntry): FileEntry | undefined => {
      if (fsZds.relative(entry.path, path) === '') return entry
      for (const child of entry.children ?? []) {
        const match = visit(child)
        if (match) return match
      }
    }
    return visit(opening.root())
  }
  return {
    exists: async (path) => !!find(path),
    readDirectory: async (path) =>
      (find(path)?.children ?? []).map((entry) => entry.name),
    readFile: async (path) => {
      const relative = getContainedRelativePath(
        { relative: (from, to) => fsZds.relative(from, to), sep: fsZds.sep },
        opening.root().path,
        path
      )
      if (!relative) return Promise.reject(new Error('Expected a project file'))
      for (const editor of editors) {
        const src = editor.src.peek()
        if (src && fsZds.relative(src, path) === '')
          return new TextEncoder().encode(editor.contents.peek())
      }
      return opening.readBytes(relative)
    },
  }
}

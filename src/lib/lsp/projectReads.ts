import type { Editor } from '@src/lib/editors/registry/contract'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import type { FileReadOperations } from '@src/lib/fileSystem/workerBridge'
import { getContainedRelativePath } from '@src/lib/fileSystem/pathContainment'
import fsZds from '@src/lib/fs-zds'
import type { FileEntry } from '@src/lib/project'
/** Imports resolve against the opening that started this worker, including unsaved text. */
export function projectReads(
  opening: OpenProjectSession,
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
    return visit(opening.project.peek().contents)
  }
  return {
    exists: async (path) => !!find(path),
    readDirectory: async (path) =>
      (find(path)?.children ?? []).map((entry) => entry.name),
    readFile: async (path) => {
      const relative = getContainedRelativePath(
        { relative: (from, to) => fsZds.relative(from, to), sep: fsZds.sep },
        opening.project.peek().contents.path,
        path
      )
      if (!relative) return Promise.reject(new Error('Expected a project file'))
      for (const editor of editors) {
        const src = editor.src.peek()
        if (src && fsZds.relative(src, path) === '')
          return new TextEncoder().encode(editor.contents.peek())
      }
      return opening.files.readBytes(relative)
    },
  }
}

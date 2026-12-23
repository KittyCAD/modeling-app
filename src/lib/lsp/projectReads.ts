import type { Editor } from '@src/lib/editors/registry/contract'
import type { FileReadOperations } from '@src/lib/fileSystem/workerBridge'
import { getContainedRelativePath } from '@src/lib/fileSystem/pathContainment'
import fsZds from '@src/lib/fs-zds'
import type { FileEntry } from '@src/lib/project'

/** Each opening has a unique lifetime and a file tree that may change while it stays open. */
export interface LanguageProject {
  signal: AbortSignal
  caseSensitive: boolean
  root: () => FileEntry
  readBytes: (path: string) => Promise<Uint8Array>
}

/** Imports resolve against the opening that started this worker, including unsaved text. */
export function projectReads(
  opening: LanguageProject,
  editors: ReadonlySet<Pick<Editor, 'src' | 'contents' | 'binary'>>
): FileReadOperations {
  const relativeTo = (root: string, path: string) =>
    getContainedRelativePath(
      { relative: (from, to) => fsZds.relative(from, to), sep: fsZds.sep },
      root,
      path
    )
  const matches = (root: string, expected: string, candidate: string) =>
    opening.caseSensitive
      ? relativeTo(root, candidate) === expected
      : fsZds.relative(fsZds.resolve(root, expected), candidate) === ''
  const find = (path: string) => {
    const root = opening.root()
    const relative = relativeTo(root.path, path)
    if (relative === undefined) {
      return undefined
    }
    const visit = (entry: FileEntry): FileEntry | undefined => {
      if (matches(root.path, relative, entry.path)) {
        return entry
      }
      for (const child of entry.children ?? []) {
        const match = visit(child)
        if (match) {
          return match
        }
      }
    }
    return visit(root)
  }
  return {
    exists: async (path) => !!find(path),
    readDirectory: async (path) =>
      (find(path)?.children ?? []).map((entry) => entry.name),
    listFiles: async (path) => {
      const files: string[] = []
      const visit = (entry: FileEntry) => {
        if (entry.children === null) {
          files.push(entry.path)
        } else {
          entry.children.forEach(visit)
        }
      }
      const entry = find(path)
      if (entry?.children) {
        entry.children.forEach(visit)
      }
      return files
    },
    readFile: async (path) => {
      const root = opening.root().path
      const relative = relativeTo(root, path)
      if (!relative) {
        return Promise.reject(new Error('Expected a project file'))
      }
      for (const editor of editors) {
        const src = editor.src.peek()
        if (src && matches(root, relative, src)) {
          return (
            editor.binary?.peek().slice() ??
            new TextEncoder().encode(editor.contents.peek())
          )
        }
      }
      return opening.readBytes(relative)
    },
  }
}

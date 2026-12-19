import type { FileEntry } from '@src/lib/project'

export function listProjectFileEntries(
  entries: readonly FileEntry[]
): FileEntry[] {
  const files: FileEntry[] = []
  const visit = (entries: readonly FileEntry[]) => {
    for (const entry of entries) {
      if (entry.children === null) files.push(entry)
      else visit(entry.children)
    }
  }
  visit(entries)
  return files
}

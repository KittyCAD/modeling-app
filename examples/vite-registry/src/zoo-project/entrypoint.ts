import type { Entry, RelativePath } from '../file-system/contract.ts'
import type { FolderMatchContext } from '../resource-workspaces/contract.ts'

async function existingFile(folder: FolderMatchContext, entries: readonly Entry[], path: RelativePath) {
  let listing = entries
  for (let index = 0; index < path.length; index++) {
    const kind = index === path.length - 1 ? 'file' : 'folder'
    if (!listing.some((entry) => entry.kind === kind && entry.name === path[index])) return false
    if (kind === 'folder') listing = await folder.list(path.slice(0, index + 1))
  }
  return true
}

export function mainKcl(entries: readonly Entry[]) {
  return entries.find(({ kind, name }) => kind === 'file' && name.toLowerCase() === 'main.kcl')
}

async function firstKcl(folder: FolderMatchContext, entries: readonly Entry[], parent: RelativePath): Promise<RelativePath | undefined> {
  for (const entry of entries) {
    folder.signal.throwIfAborted()
    const path = [...parent, entry.name]
    if (entry.kind === 'file' && entry.name.toLowerCase().endsWith('.kcl')) return path
    if (entry.kind === 'folder') {
      const match = await firstKcl(folder, await folder.list(path), path)
      if (match) return match
    }
  }
}

export async function selectEntrypoint(folder: FolderMatchContext, entries: readonly Entry[], declared?: RelativePath) {
  if (declared && await existingFile(folder, entries, declared)) return declared
  const main = mainKcl(entries)
  return main ? [main.name] : firstKcl(folder, entries, [])
}

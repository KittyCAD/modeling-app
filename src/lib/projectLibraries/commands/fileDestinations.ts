import { getRelativePathIfContained } from '@src/lib/paths'
import {
  findCatalogProjectByPath,
  getCatalogProjectDisplayName,
} from '@src/lib/projectLibraries/catalog'
import type { ProjectCatalogEntry } from '@src/lib/projectLibraries/registry/catalog'

/** File writes require a concrete writable folder. Remote storage is available
 * here only for the currently mounted project. Choices carry catalog IDs. */
export function fileDestinations(
  directory: string,
  entries: readonly ProjectCatalogEntry[],
  currentPath?: string
) {
  const choices = entries.flatMap(
    ({ id, source, localProjectPath: path, readWriteAccess, title }) => {
      if (!directory || source !== 'local' || !path || !readWriteAccess)
        return []
      const relative = getRelativePathIfContained(directory, path)
      return relative ? [{ id, path, title: title?.trim() || relative }] : []
    }
  )
  if (currentPath && !choices.some((choice) => choice.path === currentPath)) {
    const current = findCatalogProjectByPath(entries, currentPath)
    if (current?.readWriteAccess)
      choices.unshift({
        id: current.id,
        path: currentPath,
        title: getCatalogProjectDisplayName(current),
      })
  }
  const seen = new Set<string>()
  const duplicates = new Set<string>()
  for (const { title } of choices) {
    if (seen.has(title)) duplicates.add(title)
    seen.add(title)
  }
  return choices.map((choice) =>
    duplicates.has(choice.title)
      ? { ...choice, title: choice.title + ' (' + choice.path + ')' }
      : choice
  )
}

export function fileDestinationOptions(
  destinations: ReturnType<typeof fileDestinations>,
  currentPath?: string
) {
  return destinations.map(({ id, title, path }) => ({
    value: id,
    name: title,
    isCurrent: path === currentPath,
  }))
}

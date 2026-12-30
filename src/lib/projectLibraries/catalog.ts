import { FILE_EXT } from '@src/lib/constants'
import type { ProjectCatalogEntry } from '@src/lib/projectLibraries/registry/catalog'

export function getCatalogProjectDisplayName(project: ProjectCatalogEntry) {
  return (project.title || project.name).replace(FILE_EXT, '')
}

export function findCatalogProjectByPath(
  entries: readonly ProjectCatalogEntry[],
  projectPath: string
) {
  return entries.find(
    (entry) =>
      entry.localProjectPath === projectPath ||
      entry.projectPath === projectPath
  )
}

export function catalogProjectDisplayNameExists({
  entries,
  requestedName,
  projectId,
}: {
  entries: readonly ProjectCatalogEntry[] | undefined
  requestedName: string
  projectId: string
}) {
  const selected = entries?.find((project) => project.id === projectId)
  return Boolean(
    entries?.some(
      (project) =>
        project.id !== projectId &&
        (!selected?.libraryIds?.length ||
          !project.libraryIds?.length ||
          project.libraryIds.some((id) => selected.libraryIds!.includes(id))) &&
        getCatalogProjectDisplayName(project) === requestedName
    )
  )
}

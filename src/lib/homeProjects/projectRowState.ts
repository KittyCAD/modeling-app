import { findCatalogProjectByPath } from '@src/lib/projectLibraries/catalog'
import type { Project } from '@src/lib/projectSession/next/types'
import type { ProjectCatalogEntry } from '@src/lib/projectLibraries/registry/catalog'

export function activeProjectEntry(
  entries: readonly ProjectCatalogEntry[],
  current: Project | undefined
) {
  return current?.storage
    ? entries.find(
        (entry) => entry.remoteProjectId === current.storage?.projectId
      )
    : current && findCatalogProjectByPath(entries, current.contents.path)
}

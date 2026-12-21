import { findHomeProjectByPath } from '@src/lib/homeProjects'
import type { Project } from '@src/lib/projectSession/next/types'
import type { HomeProjectEntry } from '@src/registry/contracts/homeProjects'

export function activeProjectEntry(
  entries: readonly HomeProjectEntry[],
  current: Project | undefined
) {
  return current?.storage
    ? entries.find(
        (entry) => entry.remoteProjectId === current.storage?.projectId
      )
    : current && findHomeProjectByPath(entries, current.contents.path)
}

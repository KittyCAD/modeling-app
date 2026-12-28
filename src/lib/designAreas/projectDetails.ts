import type { ProjectCatalogEntry } from '@src/lib/projectLibraries/registry/catalog'

const syncDetails = {
  local: '',
  'cloud-only': '',
  synced: 'Synced',
  syncing: 'Syncing',
  conflicted: 'Sync conflict',
}

const date = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' })

export const editedLabel = 'Edited'

export function projectDetails(project: ProjectCatalogEntry) {
  const count = project.kclFileCount
  return {
    name: project.title || project.name,
    files:
      count == null
        ? 'Files unknown'
        : `${count} file${count === 1 ? '' : 's'}`,
    location: project.source === 'remote' ? 'Cloud' : 'Local',
    sync: syncDetails[project.status],
    edited:
      project.modified == null ? 'Date unknown' : date.format(project.modified),
  }
}

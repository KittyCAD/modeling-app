import type { CloudStorageService } from '@src/lib/cloudProjects/registry/contract'
import { cloudRevisionLabel } from '@src/lib/cloudProjects/revisionLabel'
import { cloudProjectId } from '@src/lib/projectSession/next/types'
import type {
  VersionHistoryContribution,
  VersionHistorySource,
} from '@src/lib/versionControl/registry/contract'

export function cloudVersionHistory(
  versions: CloudStorageService['versions']
): VersionHistoryContribution {
  function catalog() {
    const owner = versions.accountId.value
    const queries = versions.queries()
    function byId(id: string): VersionHistorySource {
      return {
        owner,
        projectId: id,
        tools: queries.tools(id),
        async list(cursor, signal) {
          const page = await queries.list(id, cursor, signal)
          return {
            items: page.items.map((row) => ({
              id: row.id,
              label: cloudRevisionLabel(row.id),
              title: row.title || 'Untitled',
              createdAt: row.created_at,
              current: !!row.is_current,
              ancestry: row.ancestry_status,
              parent:
                row.ancestry_status === 'recorded'
                  ? row.parent_version_id
                  : undefined,
              preview: row.preview_status,
            })),
            nextCursor: page.next_page ?? undefined,
          }
        },
        destination: (versionId) => ({
          scope: 'project',
          project: { kind: 'cloud', id, versionId },
        }),
      }
    }
    return { owner, projects: queries.projects, byId }
  }
  return {
    id: 'cloudProjects',
    label: 'Zoo Cloud',
    catalog,
    bind(opening) {
      const project = opening.project.peek()
      const id = cloudProjectId(project)
      if (!id) {
        return
      }
      return { ...catalog().byId(id), viewing: project.version?.versionId }
    },
  }
}

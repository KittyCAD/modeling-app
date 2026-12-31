import { AQUARIUM_VERSION } from '@src/lib/constants'
import { cloudRevisionLabel } from '@src/lib/cloudProjects/revisionLabel'
import type { CloudStorageService } from '@src/lib/cloudProjects/registry/contract'
import type { VersionHistoryContribution } from '@src/lib/versionControl/registry/contract'

export function cloudVersionHistory(
  versions: CloudStorageService['versions']
): VersionHistoryContribution {
  return {
    id: 'cloudProjects',
    label: 'Zoo Cloud',
    bind(project) {
      if (project.type !== 'cloud') return
      const id = project.projectId
      const open = (versionId: string, signal: AbortSignal) =>
        versions.open(id, versionId, signal)
      if (project.versionId === AQUARIUM_VERSION) return { open }
      return {
        open,
        history: {
          owner: versions.accountId.value,
          viewing: project.versionId,
          async list(cursor, signal) {
            const page = await versions.list(id, cursor, signal)
            return {
              items: page.items.map((row) => ({
                id: row.id,
                label: cloudRevisionLabel(row.id),
                title: row.title || 'Untitled',
                createdAt: row.created_at,
                current: !!row.is_current,
              })),
              nextCursor: page.next_page ?? undefined,
            }
          },
          destination: (versionId) => ({
            scope: 'project',
            project: { kind: 'cloud', id, versionId },
          }),
        },
      }
    },
  }
}

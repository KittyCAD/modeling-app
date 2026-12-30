import { DeleteConfirmationDialog } from '@src/components/DeleteProjectDialog'
import {
  getHomeProjectDeleteWarningMessage,
  shouldPreserveRemoteOnHomeProjectDelete,
} from '@src/lib/homeProjects/deletion'
import { trap } from '@src/lib/trap'
import { toSync } from '@src/lib/utils'
import type { LibraryProjectOperations } from '@src/lib/projectLibraries/registry/projectOperations'
import type { ProjectCatalogEntry } from '@src/lib/projectLibraries/registry/catalog'

export function ProjectDeleteDialog({
  project,
  projectName,
  actions,
  busy,
  onDismiss,
}: {
  project: ProjectCatalogEntry
  projectName: string
  actions: LibraryProjectOperations
  busy: boolean
  onDismiss: () => void
}) {
  const deleteProjectDisplayName = projectName || 'this file'
  const deleteWarningMessage = getHomeProjectDeleteWarningMessage(
    project,
    deleteProjectDisplayName
  )
  const deleteConfirmationMessage = shouldPreserveRemoteOnHomeProjectDelete(
    project
  )
    ? `Are you sure you want to delete the local copy of "${deleteProjectDisplayName}"? This action cannot be undone.`
    : `Are you sure you want to delete "${deleteProjectDisplayName}"? This action cannot be undone.`
  return (
    <DeleteConfirmationDialog
      title="Delete Project"
      confirmDisabled={busy || !actions.canDelete(project)}
      onConfirm={toSync(
        async () => {
          if (
            busy ||
            actions.pendingActions.peek().has(project.id) ||
            !actions.canDelete(project)
          )
            return
          onDismiss()
          await actions.delete(project)
        },
        (error) => {
          trap(error)
        }
      )}
      onDismiss={onDismiss}
    >
      <p className="my-4 text-wrap break-words">{deleteWarningMessage}</p>
      <p className="my-4 text-wrap break-words">{deleteConfirmationMessage}</p>
    </DeleteConfirmationDialog>
  )
}

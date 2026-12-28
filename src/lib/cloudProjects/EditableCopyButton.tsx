import { selectCommand } from '@src/lib/commandUtils'
import type { CommandSystemService } from '@src/registry/contracts/commands'
import type { HomeProjectActionsService } from '@src/lib/homeProjects/registry/contract'
import type { ProjectCatalogEntry } from '@src/lib/projectLibraries/registry/catalog'

export function getEditableCopyAction(
  project: ProjectCatalogEntry | undefined,
  commands: CommandSystemService | undefined,
  actions: HomeProjectActionsService | undefined
) {
  if (
    !project ||
    project.readWriteAccess ||
    !commands ||
    !actions?.canDuplicateToLibrary(project)
  ) {
    return undefined
  }
  return () =>
    selectCommand(commands, {
      groupId: 'projects',
      name: 'Duplicate project',
      argDefaultValues: { project: project.id },
    })
}

export function EditableCopyButton({
  className,
  onClick,
}: {
  className?: string
  onClick: () => void
}) {
  return (
    <button type="button" className={className} onClick={onClick}>
      Create an editable copy
    </button>
  )
}

import { useSignals } from '@preact/signals-react/runtime'
import { selectCommand } from '@src/lib/commandUtils'
import { findHomeProjectByPath } from '@src/lib/homeProjects'
import {
  commandSystemService,
  type CommandSystemService,
} from '@src/registry/contracts/commands'
import {
  homeProjectActionsService,
  homeProjectEntriesFacet,
  type HomeProjectActionsService,
  type HomeProjectEntry,
} from '@src/registry/contracts/homeProjects'
import type { Registry } from 'plankton'

export function CreateEditableCopyButton({
  registry,
  projectPath,
  className,
}: {
  registry: Registry
  projectPath: string
  className?: string
}) {
  useSignals()
  const project = findHomeProjectByPath(
    registry.observe(homeProjectEntriesFacet).value,
    projectPath
  )
  const onClick = getEditableCopyAction(
    project,
    registry.optional(commandSystemService),
    registry.optional(homeProjectActionsService)
  )
  return onClick ? (
    <EditableCopyButton className={className} onClick={onClick} />
  ) : null
}

export function getEditableCopyAction(
  project: HomeProjectEntry | undefined,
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

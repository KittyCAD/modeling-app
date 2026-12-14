import { useSignals } from '@preact/signals-react/runtime'
import { selectCommand } from '@src/lib/commandUtils'
import { findHomeProjectByPath } from '@src/lib/homeProjects'
import { commandSystemService } from '@src/registry/contracts/commands'
import {
  homeProjectActionsService,
  homeProjectEntriesFacet,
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
  const commands = registry.optional(commandSystemService)
  if (
    !project ||
    project.readWriteAccess ||
    !commands ||
    !registry
      .optional(homeProjectActionsService)
      ?.canDuplicateToLibrary(project)
  ) {
    return null
  }

  return (
    <button
      type="button"
      className={className}
      onClick={() =>
        selectCommand(commands, {
          groupId: 'projects',
          name: 'Duplicate project',
          argDefaultValues: { project: project.id },
        })
      }
    >
      Create an editable copy
    </button>
  )
}

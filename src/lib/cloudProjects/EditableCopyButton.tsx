import { useState } from 'react'
import { trap } from '@src/lib/trap'
import { selectCommand } from '@src/lib/commandUtils'
import type { CommandSystemService } from '@src/registry/contracts/commands'
import type {
  HomeProjectActionsService,
  HomeProjectEntry,
} from '@src/registry/contracts/homeProjects'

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
  label = 'Create an editable copy',
}: {
  className?: string
  onClick: () => void | Promise<void>
  label?: string
}) {
  const [busy, setBusy] = useState(false)
  return (
    <button
      type="button"
      className={className}
      disabled={busy}
      onClick={() => {
        const pending = onClick()
        if (pending) {
          setBusy(true)
          void pending
            .catch((error) => trap(error))
            .finally(() => setBusy(false))
        }
      }}
    >
      {label}
    </button>
  )
}

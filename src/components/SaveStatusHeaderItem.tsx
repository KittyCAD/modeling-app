import { useSignals } from '@preact/signals-react/runtime'
import { CreateEditableCopyButton } from '@src/components/CreateEditableCopyButton'
import { FileSaveStatus } from '@src/components/FileSaveStatus'
import type { Registry } from 'plankton'
import { projectSession } from '@src/registry/contracts/projectSession'

export function SaveStatusHeaderItem({ registry }: { registry: Registry }) {
  useSignals()
  const session = registry.optional(projectSession)
  if (!session) return null
  const path = session.project.value?.path
  return (
    <FileSaveStatus
      project={session.project}
      storageFor={session.storageFor}
      retrySave={session.retrySave}
      readOnlyAction={
        path && (
          <CreateEditableCopyButton registry={registry} projectPath={path} />
        )
      }
    />
  )
}

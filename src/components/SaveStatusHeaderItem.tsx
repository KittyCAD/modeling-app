import { useSignals } from '@preact/signals-react/runtime'
import { CreateEditableCopyButton } from '@src/components/CreateEditableCopyButton'
import { FileSaveStatus } from '@src/components/FileSaveStatus'
import type { App } from '@src/lib/app'
import { projectSession } from '@src/registry/contracts/projectSession'

export function SaveStatusHeaderItem({ app }: { app: Pick<App, 'registry'> }) {
  useSignals()
  const session = app.registry.optional(projectSession)
  if (!session) return null
  const path = session.project.value?.path
  return (
    <FileSaveStatus
      project={session.project}
      storageFor={session.storageFor}
      retrySave={session.retrySave}
      readOnlyAction={
        path && (
          <CreateEditableCopyButton
            registry={app.registry}
            projectPath={path}
          />
        )
      }
    />
  )
}

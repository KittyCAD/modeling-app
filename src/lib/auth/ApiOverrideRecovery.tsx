import { ActionButton } from '@src/components/ActionButton'
import env, {
  getApiSubdomainOverride,
  onEnvironmentDomainChange,
} from '@src/env'
import { SignInAlertIcon } from '@src/lib/auth/SignInAlertIcon'
import { useApp } from '@src/lib/boot'
import { applyApiSubdomainOverride } from '@src/lib/desktop'
import { reportRejection, trap } from '@src/lib/trap'
import { useSyncExternalStore } from 'react'

export function ApiOverrideRecovery() {
  const { fileOperations } = useApp()
  const apiUrl = useSyncExternalStore(onEnvironmentDomainChange, () =>
    getApiSubdomainOverride() ? env().VITE_ZOO_API_BASE_URL : undefined
  )
  if (!apiUrl) return null

  return (
    <div className="mt-4 flex w-full min-w-0 flex-col items-start gap-2 rounded-[10px] border border-warn-70/25 bg-warn-10/15 p-3 text-sm text-default dark:border-warn-40/20 dark:bg-warn-80/10">
      <p className="flex items-center gap-2 font-medium">
        <SignInAlertIcon tone="warning" />
        API override active
      </p>
      <p className="w-full select-text [overflow-wrap:anywhere]">{apiUrl}</p>
      <p className="text-2">
        Clear the override to reconnect to the default API.
      </p>
      <ActionButton
        Element="button"
        variant="secondary"
        onClick={() =>
          void applyApiSubdomainOverride(fileOperations, '')
            .then(trap)
            .catch(reportRejection)
        }
      >
        Clear API override
      </ActionButton>
    </div>
  )
}

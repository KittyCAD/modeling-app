import { ActionButton } from '@src/components/ActionButton'
import env, {
  getApiSubdomainOverride,
  onEnvironmentDomainChange,
} from '@src/env'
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
    <div className="mt-4 flex flex-wrap items-center gap-2 rounded border border-warn-70 bg-warn-10/30 p-3 text-sm dark:border-warn-80 dark:bg-warn-80/20">
      <p className="w-full break-all">
        <strong>API override active</strong> {apiUrl}
      </p>
      <p>Clear the override to reconnect to the default API.</p>
      <ActionButton
        Element="button"
        tabIndex={0}
        className="py-1.5"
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

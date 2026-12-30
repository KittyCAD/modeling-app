import { useSignals } from '@preact/signals-react/runtime'
import { Toggle } from '@src/components/Toggle/Toggle'
import { SettingsSection } from '@src/lib/settings/components/SettingsSection'
import { personalPluginsService } from '@src/lib/personalPlugins/registry/contract'
import type { InstalledPluginSettings } from '@src/lib/personalPlugins/installations'

import { reportRejection } from '@src/lib/trap'
import type { Registry } from 'plankton'

// Show the list only while an account owns the service. Signing out removes
// the old account's controls even when Settings stays open.
export function InstalledPluginsSection({ registry }: { registry: Registry }) {
  useSignals()
  const resolution = registry.observe(personalPluginsService).value
  return resolution.kind === 'ready' ? (
    <InstalledPlugins manager={resolution.value} />
  ) : null
}

/** Keep approval actions visually distinct from routine controls in Settings. */
const pluginButton =
  'inline-flex min-h-9 items-center justify-center gap-2 rounded-md border b-4 bg-default px-3 py-2 text-sm font-medium text-default transition-colors hover:bg-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-default'
const pluginPrimaryButton = `${pluginButton} !border-transparent !bg-primary !text-6 dark:!text-default hover:!bg-primary/90`
const pluginQuietButton = `${pluginButton} !border-transparent !bg-transparent text-2 hover:!bg-2`

/** Settings remain available when an installed source is closed, missing, or invalid. */
export function InstalledPlugins({
  manager,
}: {
  manager: InstalledPluginSettings
}) {
  useSignals()
  const busy = manager.busy.value

  if (
    manager.ready.value &&
    !manager.entries.value.length &&
    !manager.error.value
  )
    return null
  return (
    <section aria-label="Installed personal plugins">
      <h2 className="text-base font-semibold">Installed personal plugins</h2>
      {manager.error.value ? (
        <div role="alert" className="text-sm">
          {manager.error.value.message}
          <button
            type="button"
            className={pluginButton}
            disabled={busy}
            onClick={() => void manager.restore().catch(reportRejection)}
          >
            Retry
          </button>
        </div>
      ) : (
        !manager.ready.value && <p role="status">Loading installed plugins…</p>
      )}
      {manager.entries.value.map((entry) => {
        const { installation, failedAction, review, running } = entry
        const heading = `installed-plugin-${installation.id}`

        return (
          <article
            key={installation.id}
            aria-labelledby={heading}
            className="min-w-0 border-b b-5 last:border-b-0"
          >
            <SettingsSection
              stacked
              headingId={heading}
              title={installation.name}
              headingClassName="break-all text-sm font-medium"
              description={installation.description}
            >
              <div className="flex flex-wrap items-center gap-3">
                <Toggle
                  aria-labelledby={heading}
                  name={`${heading}-enabled`}
                  checked={installation.enabled}
                  disabled={busy || !!failedAction}
                  onChange={(event) =>
                    void manager
                      .setEnabled(installation.id, event.target.checked)
                      .catch(reportRejection)
                  }
                />

                {failedAction ||
                (installation.enabled && !running && !review && !busy) ? (
                  <button
                    type="button"
                    className={pluginButton}
                    disabled={busy}
                    onClick={() =>
                      void manager.retry(installation.id).catch(reportRejection)
                    }
                  >
                    Retry {failedAction}
                  </button>
                ) : null}
              </div>
              {(!running && installation.enabled) || failedAction || review ? (
                <p role="status" className="mt-2 break-words text-xs text-2">
                  {entry.status}
                </p>
              ) : null}
              <details className="mt-2 text-sm">
                <summary className="cursor-pointer text-2 hover:text-default">
                  Manage access and installation
                </summary>
                <p className="mt-2 break-all text-xs text-2">
                  {installation.pluginId}
                  {installation.version && ` · v${installation.version}`}
                </p>

                <p className="mt-2 text-sm text-2">
                  {entry.grants.includes('ui.notify')
                    ? 'Can show notifications in ZDS.'
                    : 'No permissions approved.'}
                </p>
                {review && (
                  <p className="mt-2 break-words text-xs leading-5 text-2">
                    Requested access awaiting approval:{' '}
                    <code className="break-all">
                      {review.missing.join(', ')}
                    </code>
                  </p>
                )}
                <div className="mt-3 flex flex-wrap gap-2">
                  {review && (
                    <button
                      className={pluginPrimaryButton}
                      type="button"
                      disabled={busy || !!failedAction || !installation.enabled}
                      onClick={() => {
                        void review.approve().catch(reportRejection)
                      }}
                    >
                      Approve requested permissions
                    </button>
                  )}
                  {entry.grants.length > 0 && (
                    <button
                      className={pluginButton}
                      type="button"
                      disabled={busy || !!failedAction}
                      onClick={() => {
                        void manager
                          .revokePermissions(installation.id)
                          .catch(reportRejection)
                      }}
                    >
                      Revoke permissions
                    </button>
                  )}
                  <button
                    className={pluginQuietButton}
                    type="button"
                    disabled={busy || !!failedAction}
                    onClick={() => {
                      void manager
                        .uninstall(installation.id)
                        .catch(reportRejection)
                    }}
                  >
                    Uninstall
                  </button>
                </div>
              </details>
            </SettingsSection>
          </article>
        )
      })}
    </section>
  )
}

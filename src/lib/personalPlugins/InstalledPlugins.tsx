import { CapabilitySummary } from '@src/lib/personalPlugins/CapabilitySummary'
import { useSignals } from '@preact/signals-react/runtime'
import { Toggle } from '@src/components/Toggle/Toggle'
import { SettingsSection } from '@src/lib/settings/components/SettingsSection'
import {
  pluginButton,
  pluginPrimaryButton,
  pluginQuietButton,
} from '@src/lib/personalPlugins/presentation'
import { personalPluginsService } from '@src/lib/personalPlugins/registry/contract'
import type { InstalledPluginSettings } from '@src/lib/personalPlugins/installations'
import { useSettingsNavigation } from '@src/lib/settings/SettingsNavigation'
import { pluginPermissionLabels } from '@src/lib/personalPlugins/permissions'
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
        const page = installation.enabled ? entry.settingsPage.value : undefined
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
                {page && <OpenPluginSettings id={page.id} />}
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
                {installation.source.kind === 'development' && (
                  <p className="break-all text-xs text-2">
                    Development source: {installation.source.path}
                  </p>
                )}
                <CapabilitySummary contracts={installation} />
                <p className="mt-2 text-sm text-2">
                  {entry.grants.length
                    ? entry.grants
                        .map((permission) =>
                          permission === 'ui.notify'
                            ? 'Can show notifications in ZDS.'
                            : pluginPermissionLabels[permission].description
                        )
                        .join(' ')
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
function OpenPluginSettings({ id }: { id: string }) {
  const { select } = useSettingsNavigation()
  return (
    <button
      type="button"
      className={`${pluginButton} self-start`}
      onClick={() => select({ tab: 'user', target: id })}
    >
      Open settings
    </button>
  )
}

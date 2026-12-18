import { CapabilitySummary } from '@src/lib/personalPlugins/CapabilitySummary'
import { useSignals } from '@preact/signals-react/runtime'
import { CustomIcon } from '@src/components/CustomIcon'
import {
  pluginButton,
  pluginPrimaryButton,
  pluginQuietButton,
} from '@src/lib/personalPlugins/presentation'
import { personalPluginsService } from '@src/lib/personalPlugins/registry/contract'
import type { PluginInstallations } from '@src/lib/personalPlugins/installations'
import {
  isPluginPermission,
  pluginPermissionLabels,
} from '@src/lib/personalPlugins/persistence'
import { Link } from 'react-router-dom'
import {
  InstallPluginFromFile,
  type PluginProjectFiles,
} from '@src/lib/personalPlugins/InstallPluginFromFile'
import { reportRejection } from '@src/lib/trap'
import type { Registry } from 'plankton'

export function InstalledPluginsSection({
  registry,
  project,
}: {
  registry: Registry
  project?: PluginProjectFiles
}) {
  useSignals()
  const resolution = registry.observe(personalPluginsService).value
  return resolution.kind === 'ready' ? (
    <InstalledPlugins manager={resolution.value} project={project} />
  ) : null
}

/** Settings remain available when an installed source is closed, missing, or invalid. */
export function InstalledPlugins({
  manager,
  project,
}: {
  manager: PluginInstallations
  project?: PluginProjectFiles
}) {
  useSignals()
  const busy = manager.busy.value
  return (
    <section
      aria-label="Installed personal plugins"
      className="flex flex-col gap-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-base font-semibold">
              Installed personal plugins
            </h2>
            <span className="rounded-full bg-3/50 px-2 py-0.5 text-xs text-2">
              {manager.entries.value.length}
            </span>
          </div>
          <p className="mt-1 text-sm leading-6 text-2">
            Your local plugins, saved settings, and approved access.
          </p>
        </div>
        <button
          type="button"
          className={pluginQuietButton}
          disabled={busy}
          onClick={() => {
            void manager.restore().catch(reportRejection)
          }}
        >
          <CustomIcon name="refresh" aria-hidden="true" className="h-4 w-4" />
          Reload installed plugins
        </button>
      </div>
      <InstallPluginFromFile manager={manager} project={project} />
      {busy && (
        <p role="status" className="text-xs text-2">
          Updating installed plugins...
        </p>
      )}
      {manager.error.value && (
        <p
          role="alert"
          className="rounded-lg border b-4 bg-default p-3 text-sm"
        >
          {manager.error.value.message}
        </p>
      )}
      {!manager.ready.value && !manager.error.value && (
        <p role="status" className="text-sm text-2">
          Loading installed plugins...
        </p>
      )}
      {manager.ready.value && manager.entries.value.length === 0 && (
        <div className="flex items-start gap-3 rounded-xl border border-dashed b-4 bg-default p-5">
          <CustomIcon
            name="function"
            aria-hidden="true"
            className="mt-0.5 h-5 w-5 shrink-0 text-2"
          />
          <div>
            <p className="text-sm font-medium">No plugins installed yet</p>
            <p className="mt-1 text-xs leading-5 text-2">
              Choose Install from file to add a .zds.ts or .zds.js snapshot.
            </p>
          </div>
        </div>
      )}
      {manager.entries.value.map((entry) => {
        const installation = entry.installation
        const failedAction = entry.failedAction.value
        const review = entry.review.value
        const running = entry.session.running.value && !entry.issue.value
        const pending =
          review?.manifest.permissions.filter(
            (permission) =>
              !entry.granted.value.some((grant) => grant === permission)
          ) ?? []
        const page = installation.enabled ? entry.settingsPage.value : undefined
        return (
          <article
            key={installation.id}
            aria-label={installation.name}
            className="min-w-0 overflow-hidden rounded-xl border b-4 bg-default"
          >
            <div className="flex flex-col gap-4 p-5">
              <header className="flex min-w-0 items-start gap-3">
                <div className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
                  <CustomIcon
                    name="function"
                    aria-hidden="true"
                    className="h-6 w-6"
                  />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="break-words text-base font-semibold">
                      {installation.name}
                    </h3>
                    {installation.version && (
                      <span className="break-all text-xs text-2">
                        Installed v{installation.version}
                      </span>
                    )}
                    <span className="rounded bg-2 px-2 py-0.5 text-xs text-2">
                      {installation.source.kind === 'snapshot'
                        ? 'Snapshot'
                        : 'Development'}
                    </span>
                  </div>
                  <CapabilitySummary contracts={installation} />
                  {installation.description && (
                    <p className="mt-2 whitespace-pre-line break-words text-sm leading-6 text-2">
                      {installation.description}
                    </p>
                  )}
                </div>
              </header>
              <div className="flex flex-wrap items-center gap-2 text-xs text-2">
                <code className="break-all rounded border b-4 px-2 py-1">
                  {installation.pluginId}
                </code>
                <p className="min-w-0 break-all">
                  {installation.source.kind === 'snapshot'
                    ? 'Installed snapshot'
                    : `Development source: ${installation.source.path}`}
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-2/70 p-3">
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    aria-label="Enabled, including on startup"
                    className="h-4 w-4 accent-primary"
                    checked={installation.enabled}
                    disabled={busy || !!failedAction}
                    onChange={(event) => {
                      void manager
                        .setEnabled(installation.id, event.target.checked)
                        .catch(reportRejection)
                    }}
                  />
                  <span>
                    <span className="block font-medium">
                      Enabled, including on startup
                    </span>
                    <span className="mt-0.5 block text-xs text-2">
                      {installation.enabled
                        ? 'Available across ZDS sessions.'
                        : 'Settings are kept while this plugin is disabled.'}
                    </span>
                  </span>
                </label>
                <p
                  role="status"
                  className={`flex max-w-full items-center gap-1.5 break-words text-xs ${running ? 'text-primary' : 'text-2'}`}
                >
                  <span
                    aria-hidden="true"
                    className={`h-1.5 w-1.5 shrink-0 rounded-full ${running ? 'bg-primary' : 'bg-4'}`}
                  />
                  {entry.status.value}
                </p>
              </div>
              <div className="border-t b-4 pt-4">
                <h4 className="flex items-center gap-2 text-sm font-semibold">
                  <CustomIcon
                    name="lockClosed"
                    aria-hidden="true"
                    className="h-4 w-4 text-2"
                  />
                  Permissions
                </h4>
                <p className="mt-2 text-sm text-2">
                  {entry.granted.value.length
                    ? entry.granted.value
                        .map((permission) =>
                          permission === 'ui.notify'
                            ? 'Can show notifications in ZDS.'
                            : pluginPermissionLabels[permission].description
                        )
                        .join(' ')
                    : 'No permissions approved.'}
                </p>
                {review && pending.length > 0 && (
                  <p className="mt-2 break-words text-xs leading-5 text-2">
                    Requested access awaiting approval:{' '}
                    <code className="break-all">{pending.join(', ')}</code>
                  </p>
                )}
                <div className="mt-3 flex flex-wrap gap-2">
                  {review && pending.length > 0 && (
                    <button
                      className={pluginPrimaryButton}
                      type="button"
                      disabled={
                        busy ||
                        !!failedAction ||
                        !installation.enabled ||
                        !review.manifest.permissions.every(isPluginPermission)
                      }
                      onClick={() => {
                        void manager
                          .approve(installation.id, review)
                          .catch(reportRejection)
                      }}
                    >
                      Approve requested permissions
                    </button>
                  )}
                  {entry.granted.value.length > 0 && (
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
                </div>
              </div>
              {page && (
                <Link
                  className={`${pluginButton} self-start`}
                  to={`?tab=user#${encodeURIComponent(page.id)}`}
                >
                  Open settings
                </Link>
              )}
              {entry.status.value === 'Running' &&
                !entry.settingsPage.value && (
                  <p className="border-t b-4 pt-3 text-xs leading-5 text-2">
                    This version does not declare settings.
                    {installation.source.kind === 'snapshot' &&
                      ' Snapshots keep the source from installation; install an updated copy to pick up new settings.'}
                  </p>
                )}
            </div>
            <footer className="flex flex-wrap items-center justify-between gap-2 border-t b-4 bg-2/50 px-5 py-3">
              <button
                className={pluginButton}
                type="button"
                disabled={busy || (!failedAction && !installation.enabled)}
                onClick={() => {
                  void manager.retry(installation.id).catch(reportRejection)
                }}
              >
                <CustomIcon
                  name="refresh"
                  aria-hidden="true"
                  className="h-4 w-4"
                />
                {failedAction
                  ? `Retry: ${failedAction}`
                  : 'Retry / reload source'}
              </button>
              <button
                className={pluginQuietButton}
                type="button"
                disabled={busy || !!failedAction}
                onClick={() => {
                  void manager.uninstall(installation.id).catch(reportRejection)
                }}
              >
                Uninstall
              </button>
            </footer>
          </article>
        )
      })}
    </section>
  )
}

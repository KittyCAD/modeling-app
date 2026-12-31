import type { Signal } from '@preact/signals-core'
import { PluginConflict } from '@src/lib/personalPlugins/CapabilitySummary'
import type { InstallationTarget } from '@src/lib/personalPlugins/installations'
import { useSignals } from '@preact/signals-react/runtime'
import { useId } from 'react'
import { CustomIcon } from '@src/components/CustomIcon'
import { PluginContributionSummary } from '@src/lib/personalPlugins/PluginContributionSummary'
import { PluginAuthoring } from '@src/lib/personalPlugins/PluginAuthoring'
import type { Editor } from '@src/lib/editors/registry/contract'
import type { PluginSource } from '@src/lib/personalPlugins/source'
import type { PluginSession } from '@src/lib/personalPlugins/session'
import type { ReviewBuild } from '@src/lib/personalPlugins/development'
import { ActionButton } from '@src/components/ActionButton'

import {
  isPluginPermission,
  pluginPermissionLabels,
} from '@src/lib/personalPlugins/permissions'
import { reportRejection } from '@src/lib/trap'
import styles from './PluginBuilder.module.css'

/** Builder placements for one document share its preview and access review. */
export function PluginBuilder({
  source,
  error,
  session,
  review,
  approval,
  run,
  views,
  path,
  editor,
}: {
  source: PluginSource | undefined
  error: Error | undefined
  session: Pick<
    PluginSession,
    'enabled' | 'running' | 'published' | 'stop' | 'status'
  >
  views: readonly { id: string; label: string; open?: () => void }[]
  approval: Signal<string | undefined>
  review: ReviewBuild
  run: (id: string) => Promise<void>
  path: string | undefined
  editor: Editor
}) {
  useSignals()
  const builderId = useId()

  const model = review(approval.value)
  const { permissions, supported, permissionKey, approved, installedMode } =
    model
  // A single notification grant can be made on the action itself. Document
  // and service access always require a separate review before running.
  const ask =
    !approved && permissions.length === 1 && permissions[0] === 'ui.notify'
  const action = ask ? review(permissionKey) : model
  const running = session.running.value
  const previous = running && session.published.value?.source !== source
  const status = session.status.value
  const busy = status === 'Starting...'
  const access = builderId + '-access'
  const approve = () => {
    if (ask) approval.value = permissionKey
    return action
  }
  const install = (target: InstallationTarget) =>
    void approve().install(target).catch(reportRejection)
  const blocked = model.conflict ?? model.missing
  return (
    <section aria-label="Plugin Builder" className={styles.root}>
      <div className={styles.body}>
        <div className={styles.identity}>
          <PluginAuthoring editor={editor} />
        </div>
        <div className={styles.workflow}>
          <div>
            <section aria-label="Preview" className={styles.preview}>
              <div className="flex flex-wrap items-center gap-2">
                <span
                  role="status"
                  className="mr-auto flex items-center gap-1.5 text-sm font-medium"
                >
                  <span
                    aria-hidden="true"
                    className={
                      'size-2 rounded-full ' +
                      (error
                        ? 'bg-destroy-80'
                        : running
                          ? 'bg-primary'
                          : 'bg-4')
                    }
                  />
                  {error
                    ? 'Build failed'
                    : busy
                      ? 'Starting…'
                      : previous
                        ? 'Previous preview running'
                        : running
                          ? 'Preview running'
                          : source
                            ? 'Ready to preview'
                            : 'Waiting for source'}
                </span>
                {session.enabled.value && (
                  <ActionButton
                    Element="button"
                    size="sm"
                    variant="secondary"
                    onClick={() => void session.stop().catch(reportRejection)}
                  >
                    Stop preview
                  </ActionButton>
                )}
              </div>
              {error && editor.contents.value.trim() && (
                <p role="alert" className="whitespace-pre-wrap text-sm">
                  {error.message}
                </p>
              )}
              {!['Running', 'Stopped', 'Starting...'].includes(status) && (
                <p role="alert" className="text-sm">
                  {status}
                </p>
              )}
              {blocked && <PluginConflict error={blocked} />}
              {source?.manifest.exchange && (
                <p className="text-xs text-2">
                  Install both plugins to try calls.
                </p>
              )}
              {permissions.length > 0 && (
                <section
                  id={access}
                  aria-label="Plugin access"
                  className="flex items-start gap-2 text-xs text-2"
                >
                  <CustomIcon
                    name="lockClosed"
                    aria-hidden="true"
                    className="size-4 shrink-0"
                  />
                  {!supported ? (
                    <span role="alert">
                      Unsupported permissions{' '}
                      {permissions
                        .filter((p) => !isPluginPermission(p))
                        .join(', ')}
                    </span>
                  ) : permissions.length === 1 &&
                    permissions[0] === 'ui.notify' ? (
                    <span>
                      {approved
                        ? 'Can show notifications'
                        : 'Requests access to show notifications'}
                    </span>
                  ) : (
                    <div className="space-y-2">
                      {permissions.filter(isPluginPermission).map((p) => (
                        <p key={p}>{pluginPermissionLabels[p].description}</p>
                      ))}
                      <label className="flex cursor-pointer items-center gap-2 font-medium text-default">
                        <input
                          type="checkbox"
                          aria-label="Approve the requested plugin permissions"
                          className="size-4 shrink-0 accent-primary"
                          checked={approved}
                          onChange={(e) =>
                            (approval.value = e.target.checked
                              ? permissionKey
                              : undefined)
                          }
                        />
                        Allow these permissions
                      </label>
                    </div>
                  )}
                </section>
              )}
              {(!running || previous) && source && (
                <ActionButton
                  Element="button"
                  size="sm"
                  variant="accent"
                  className="self-start"
                  aria-describedby={permissions.length ? access : undefined}
                  disabled={!action.canPreview || busy}
                  onClick={() =>
                    void approve().preview().catch(reportRejection)
                  }
                >
                  <CustomIcon
                    name="play"
                    aria-hidden="true"
                    className="size-4"
                  />
                  {ask
                    ? 'Allow & preview'
                    : running
                      ? 'Preview changes'
                      : 'Start preview'}
                </ActionButton>
              )}
            </section>
            <PluginContributionSummary
              views={views}
              run={run}
              session={session}
            />
          </div>
          {source && (
            <section aria-label="Installation" className={styles.install}>
              <h2 className="text-sm font-semibold">
                {!model.ready
                  ? 'Loading installation…'
                  : model.busy
                    ? 'Installing…'
                    : installedMode === 'snapshot'
                      ? 'Installed snapshot'
                      : installedMode === 'development'
                        ? 'Installed for development'
                        : 'Installation'}
              </h2>
              {installedMode && (
                <p role="status" className="text-xs text-2">
                  {model.installedEnabled ? 'Enabled' : 'Disabled'} ·{' '}
                  {model.installedStatus}
                </p>
              )}
              {model.issue && (
                <p role="alert" className="text-sm">
                  {model.issue.message}
                </p>
              )}
              <div className={styles.option}>
                <ActionButton
                  Element="button"
                  size="sm"
                  variant="secondary"
                  aria-describedby={permissions.length ? access : undefined}
                  disabled={!action.canInstall}
                  onClick={() => install({ kind: 'snapshot' })}
                >
                  {ask
                    ? installedMode
                      ? 'Allow & replace with snapshot'
                      : 'Allow & install snapshot'
                    : installedMode === 'snapshot'
                      ? 'Update snapshot'
                      : installedMode
                        ? 'Switch to snapshot'
                        : 'Install snapshot'}
                </ActionButton>
                <span>Keep this build across restarts.</span>
              </div>
              <div className={styles.option}>
                <ActionButton
                  Element="button"
                  size="sm"
                  variant="secondary"
                  aria-describedby={permissions.length ? access : undefined}
                  disabled={!action.canInstall || !path}
                  onClick={() => {
                    if (path) install({ kind: 'development', path })
                  }}
                >
                  {ask
                    ? installedMode
                      ? 'Allow & replace with link'
                      : 'Allow & link source'
                    : installedMode === 'development'
                      ? 'Update linked source'
                      : installedMode
                        ? 'Switch to development'
                        : 'Link source'}
                </ActionButton>
                <span>
                  {path
                    ? 'Follow edits while the file is open.'
                    : 'Save the file to link it.'}
                </span>
              </div>
            </section>
          )}
        </div>
      </div>
    </section>
  )
}

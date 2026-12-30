import { routeCall } from '@src/lib/personalPlugins/broker'
import {
  effect,
  untracked,
  computed,
  signal,
  type Signal,
  type ReadonlySignal,
} from '@preact/signals-core'
import {
  createManagedPluginSnapshot,
  emptyPluginPreferences,
  newInstallationId,
  type InstallationId,
  type ManagedPluginSnapshot,
  type PluginInstallation,
  type PluginPreferences,
  type PluginPreferencesSnapshot,
  type PluginStorage,
} from '@src/lib/personalPlugins/persistence'
import {
  createPluginSession,
  type PluginSession,
} from '@src/lib/personalPlugins/session'
import {
  compilePlugin,
  type PluginSource,
} from '@src/lib/personalPlugins/source'
import type { PluginRuntime } from '@src/lib/personalPlugins/runtime'
import { isErr, reportRejection } from '@src/lib/trap'
import {
  reviewPlugin,
  type PendingApproval,
} from '@src/lib/personalPlugins/permissions'
import type { SettingValue } from '@zoo/zds-plugin'
import type { SettingsPage } from '@src/registry/contracts/settingsPages'
import {
  acceptsSettingValue,
  readPluginSetting,
} from '@src/lib/personalPlugins/settings/schema'

import {
  installationError,
  requirementsError,
  sameContracts,
} from '@src/lib/personalPlugins/capabilities'

/** A snapshot keeps the build reviewed in Plugin Builder. A development
 * link remembers which file to follow when an editor opens it. */
export type InstallationTarget =
  | { kind: 'snapshot' }
  | { kind: 'development'; path: string }

type StopAction = 'disable' | 'revoke permissions' | 'uninstall'
// Settings needs to distinguish what the account saved from what can run now.
// For example, a failed disable write leaves the saved record enabled while
// the session stays stopped. failedAction lets the user retry that write.
interface InstalledPlugin {
  waiting: Signal<boolean>
  failedAction: Signal<StopAction | undefined>
  installation: PluginInstallation
  session: PluginSession
  review: Signal<PendingApproval | undefined>
  issue: Signal<string | undefined>
  status: ReadonlySignal<string>
  settingsPage: ReadonlySignal<SettingsPage | undefined>
  settingsValues: ReadonlySignal<Readonly<Record<string, SettingValue>>>
  suspended: boolean
  epoch: number
}

/** Manage one account's installations. Rebuild sessions from saved decisions on each restore. */
export function createPluginInstallations({
  storage,
  publish,
  notify,
  getSettingsPage = () => undefined,
}: {
  storage: PluginStorage
  publish: (
    id: InstallationId,
    runtime: PluginRuntime | undefined
  ) => Promise<Error | undefined>
  notify: (message: string) => void
  getSettingsPage?: (id: InstallationId) => SettingsPage | undefined
}) {
  const entries = signal<readonly InstalledPlugin[]>([])
  const values = signal<PluginPreferences['settings']>([])
  const ready = signal(false)
  const error = signal<Error | undefined>(undefined)
  const busy = signal(false)
  let snapshot: PluginPreferencesSnapshot = {
    preferences: emptyPluginPreferences(),
    token: null,
  }

  let unsubscribe: (() => void) | undefined
  let storeGeneration = 0

  // Editor updates can arrive while an install is saving. Track them outside
  // the settings queue so closing a file can withdraw access immediately.
  // Both settled() and dispose() wait for these updates to finish.
  const background = new Set<Promise<void>>()

  // Two editors can have different unsaved versions of the same file.
  // Keep both so closing the latest one can restore the other editor's build.
  const buffers = new Map<
    symbol,
    { path: string; source: PluginSource | Error }
  >()
  let disposed = false
  let pending = Promise.resolve<Error | undefined>(undefined)
  // Two Settings actions can change different rows in the same file. Start
  // each change from the last successful save. The storage token also catches
  // changes made by another window since this host last read the file.
  const enqueue = (work: () => Promise<Error | undefined>) => {
    const next = pending.then(async () => {
      if (disposed) return new Error('Plugin installations are closed.')
      busy.value = true
      try {
        const result = await work()
        error.value = result
        return result
      } catch (cause) {
        const result = isErr(cause) ? cause : new Error(String(cause))
        error.value = result
        return result
      } finally {
        busy.value = false
      }
    })
    pending = next
    return next
  }
  const save = async (
    preferences: PluginPreferences,
    source?: ManagedPluginSnapshot
  ) => {
    if (!ready.peek()) return new Error('Installed plugins have not loaded.')
    const saved = await storage.save(preferences, snapshot.token, source)
    if (isErr(saved)) return saved
    snapshot = saved
    values.value = saved.preferences.settings
    for (const entry of entries.peek()) {
      const installation = saved.preferences.installations.find(
        (item) => item.id === entry.installation.id
      )
      if (installation) entry.installation = installation
    }
    entries.value = [...entries.peek()]
    return undefined
  }
  const makeEntry = (installation: PluginInstallation): InstalledPlugin => {
    const settingsValues = computed(
      () =>
        values.value.find((item) => item.installationId === installation.id)
          ?.values ?? {}
    )
    const session = createPluginSession(
      (runtime) => publish(installation.id, runtime),
      notify,
      (key, contributions) =>
        readPluginSetting(contributions, key, settingsValues.peek()),
      (request, origin) => {
        const live = entries
          .peek()
          .filter((e) => !e.suspended && e.installation.enabled)
        const caller = live
          .find(
            (e) =>
              e.installation.id === installation.id &&
              e.installation.grants.includes('plugin.call')
          )
          ?.session.published.peek()
        if (disposed || !caller || caller.source !== origin)
          return new Error('This plugin is no longer active.')
        return routeCall(
          caller.source.manifest,
          request,
          live.flatMap((e) => {
            const current = e.session.published.peek()
            return current && e.installation.grants.includes('plugin.serve')
              ? [current]
              : []
          })
        )
      }
    )
    const issue = signal<string | undefined>(undefined)
    const failedAction = signal<StopAction | undefined>(undefined)
    return {
      waiting: signal(false),
      failedAction,
      installation,
      session,
      issue,
      status: computed(() =>
        failedAction.value
          ? `Stopped. Could not ${failedAction.value}. Retry to save this change before restarting ZDS.`
          : (issue.value ?? session.status.value)
      ),
      settingsPage: computed(() => getSettingsPage(installation.id)),
      settingsValues,
      review: signal<PendingApproval | undefined>(undefined),
      suspended: !installation.enabled,
      epoch: 0,
    }
  }
  const currentBuffer = (path: string) =>
    [...buffers.values()].reverse().find((buffer) => buffer.path === path)
  const find = (id: InstallationId) =>
    entries.peek().find((entry) => entry.installation.id === id)
  // A saved installation can outlive its source. Keep it visible if loading
  // fails so the user can retry or remove it. Stopping the installation increments
  // the epoch so a late read cannot start code.
  const providers = computed(() =>
    entries.value.map((entry) => ({
      installation: entry.installation,
      running: entry.session.running.value && entry.installation.enabled,
    }))
  )
  const checkRequirements = (source: PluginSource) =>
    requirementsError(source.manifest, providers.value)
  const checkInstall = (source: PluginSource) =>
    installationError(source.manifest, providers.value)
  const reconcile = async (
    entry: InstalledPlugin,
    snapshotSource?: PluginSource
  ) => {
    const epoch = ++entry.epoch
    const installation = entry.installation
    if (disposed || entry.suspended || !installation.enabled) return
    try {
      // A link can outlive its editor. Only snapshots may run a previously reviewed copy.
      const source = installation.source
      const compiled =
        source.kind === 'development'
          ? currentBuffer(source.path)?.source
          : (snapshotSource ??
            (await compilePlugin(await storage.readSnapshot(source.reference))))
      if (!compiled) {
        entry.review.value = undefined
        entry.issue.value = 'Open the linked plugin file to resume development.'
        return
      }
      if (disposed || entry.epoch !== epoch || entry.suspended) return
      if (isErr(compiled)) {
        entry.review.value = undefined
        entry.issue.value = compiled.message
        return
      }
      if (compiled.manifest.id !== installation.pluginId) {
        entry.review.value = undefined
        entry.issue.value =
          'The source now declares a different plugin. Install it separately.'
        return
      }
      entry.review.value = undefined
      if (!sameContracts(compiled.manifest, installation)) {
        entry.issue.value =
          'Capability declarations changed. Reinstall to review the new contracts.'
        return
      }
      const missing = checkRequirements(compiled)
      if (missing) {
        entry.issue.value = missing.message
        entry.waiting.value = true
        return
      }
      entry.waiting.value = false
      const review = reviewPlugin(compiled, new Set(installation.grants))
      entry.review.value = review.kind === 'requested' ? review : undefined
      if (review.kind !== 'approved') {
        entry.issue.value =
          review.kind === 'unsupported'
            ? `This version of ZDS cannot grant: ${review.unsupported.join(', ')}.`
            : 'Permission approval required.'
        return
      }
      entry.issue.value = undefined
      await entry.session.start(review)
    } catch (cause) {
      if (!disposed && entry.epoch === epoch) {
        entry.review.value = undefined
        entry.issue.value = `Source unavailable: ${isErr(cause) ? cause.message : String(cause)}`
      }
    }
  }
  function refreshDevelopment(path: string, closing = false) {
    for (const entry of entries.peek()) {
      const source = entry.installation.source
      if (source.kind !== 'development' || source.path !== path) continue
      if (closing) {
        // The active editor owns its approval request and runtime, even if another buffer remains.
        entry.review.value = undefined
        void entry.session.stop().catch(reportRejection)
      }
      const updating = reconcile(entry).catch(reportRejection)
      background.add(updating)
      void updating
        .then(() => background.delete(updating))
        .catch(reportRejection)
    }
  }
  // Published instances are the source of availability. Withdrawal stops downstream
  // callbacks immediately. Recheck queued starts against the latest opening and grants.
  const stopWatching = effect(() => {
    const available = providers.value
    for (const entry of entries.value) {
      const waiting = entry.waiting.value
      const published = entry.session.published.value
      if (entry.suspended || (!waiting && !published)) continue
      const missing = requirementsError(entry.installation, available)
      untracked(() => {
        if (missing && published) {
          entry.epoch++
          entry.issue.value = missing.message
          entry.waiting.value = true
          void entry.session.stop().catch(reportRejection)
        } else if (waiting && !missing) {
          entry.waiting.value = false
          void enqueue(async () => {
            if (
              find(entry.installation.id) === entry &&
              !entry.session.running.peek()
            )
              await reconcile(entry)
            return undefined
          }).catch(reportRejection)
        }
      })
    }
  })
  function suspend(entry: InstalledPlugin) {
    entry.review.value = undefined
    entry.suspended = true
    entry.epoch++
  }

  // Stop callbacks before waiting for a write. If it fails, leave this session
  // stopped. A reload or restart can still read the old grants from disk.
  function stopAndSave(id: InstallationId, action: StopAction) {
    const active = find(id)
    if (active) {
      suspend(active)
      void active.session.stop().catch(reportRejection)
    }
    return enqueue(async () => {
      const entry = find(id)
      if (!entry) return new Error('Plugin installation was removed.')
      if (entry !== active) {
        suspend(entry)
        await entry.session.stop()
      }
      const preferences = snapshot.preferences
      const installations =
        action === 'uninstall'
          ? preferences.installations.filter((item) => item.id !== id)
          : preferences.installations.map((item) => {
              if (item.id !== id) return item
              return action === 'disable'
                ? { ...item, enabled: false }
                : { ...item, grants: [] }
            })
      const failed = await save({
        ...preferences,
        settings:
          action === 'uninstall'
            ? preferences.settings.filter((item) => item.installationId !== id)
            : preferences.settings,
        installations,
      }).catch((cause: unknown) =>
        isErr(cause) ? cause : new Error(String(cause))
      )
      if (failed) entry.failedAction.value = action
      if (failed || disposed) return failed
      entry.failedAction.value = undefined
      entry.issue.value = undefined
      if (action === 'uninstall') {
        await entry.session.dispose()
        entries.value = entries.peek().filter((item) => item !== entry)
      } else if (action === 'revoke permissions') {
        entry.suspended = !entry.installation.enabled
        await reconcile(entry)
      }
      return undefined
    })
  }
  const restore = () =>
    enqueue(async () => {
      const generation = ++storeGeneration
      unsubscribe?.()
      unsubscribe = undefined
      // A reload revokes old instances before accepting another configuration snapshot.
      ready.value = false
      for (const entry of entries.peek()) {
        suspend(entry)
      }
      await Promise.all(entries.peek().map((entry) => entry.session.dispose()))
      entries.value = []
      if (disposed) return undefined
      // Another window may have revoked a grant. Stop now, even if an earlier
      // load is still waiting on storage. Its result must not restart the plugin.
      unsubscribe = storage.subscribe?.(() => {
        storeGeneration++
        for (const entry of entries.peek()) {
          suspend(entry)
          void entry.session.stop().catch(reportRejection)
        }
        void restore().catch(reportRejection)
      })
      const loaded = await storage.load()
      if (isErr(loaded)) return loaded
      if (disposed || generation !== storeGeneration) return undefined
      snapshot = loaded
      values.value = loaded.preferences.settings
      entries.value = loaded.preferences.installations.map(makeEntry)
      ready.value = true
      for (const entry of entries.peek()) await reconcile(entry)
      return undefined
    })
  const install = (
    source: PluginSource,
    target: InstallationTarget,
    approved: ReadonlySet<string>
  ) =>
    enqueue(async () => {
      const review = reviewPlugin(source, approved)
      if (review.kind !== 'approved')
        return new Error('Approve the plugin permissions before installation.')
      if (target.kind === 'development' && !target.path)
        return new Error(
          'Development installations require a saved source path.'
        )
      // An author can copy another plugin's ID. Use it to find what an
      // explicit reinstall replaces. Keep the first installation's command
      // namespace and replace all old grants with the new approval.
      const incompatible = checkInstall(source)
      if (incompatible) return incompatible
      const previous = snapshot.preferences.installations.filter(
        (item) => item.pluginId === source.manifest.id
      )
      const replacedIds = new Set(previous.map((item) => item.id))
      const replacedEntries = entries
        .peek()
        .filter((entry) => replacedIds.has(entry.installation.id))
      let managed: ManagedPluginSnapshot | undefined
      let installedSource: PluginInstallation['source']
      if (target.kind === 'snapshot') {
        const copy = await createManagedPluginSnapshot(source.source)
        if (isErr(copy)) return copy
        managed = copy
        installedSource = { kind: 'snapshot', reference: copy.reference }
      } else {
        installedSource = target
      }
      const id = previous[0]?.id ?? newInstallationId()
      if (isErr(id)) return id
      const installation: PluginInstallation = {
        id,
        pluginId: source.manifest.id,
        name: source.manifest.name,
        ...(source.manifest.version
          ? { version: source.manifest.version }
          : {}),
        ...(source.manifest.description
          ? { description: source.manifest.description }
          : {}),
        enabled: previous[0]?.enabled ?? true,
        source: installedSource,
        ...(source.manifest.interfaces
          ? { interfaces: source.manifest.interfaces }
          : {}),
        ...(source.manifest.provides
          ? { provides: source.manifest.provides }
          : {}),
        ...(source.manifest.requires
          ? { requires: source.manifest.requires }
          : {}),
        grants: review.permissions,
        ...(source.manifest.exchange
          ? { exchange: source.manifest.exchange }
          : {}),
      }
      const failed = await save(
        {
          ...snapshot.preferences,
          installations: previous.length
            ? snapshot.preferences.installations.flatMap((item) =>
                item.id === installation.id
                  ? [installation]
                  : replacedIds.has(item.id)
                    ? []
                    : [item]
              )
            : [...snapshot.preferences.installations, installation],
          settings: snapshot.preferences.settings.filter(
            (item) =>
              !replacedIds.has(item.installationId) ||
              item.installationId === installation.id
          ),
        },
        managed
      )
      if (failed || disposed) return failed
      for (const entry of replacedEntries) {
        suspend(entry)
      }
      await Promise.all(replacedEntries.map((entry) => entry.session.dispose()))
      if (disposed) return undefined
      const entry = makeEntry(installation)
      const remaining = entries
        .peek()
        .filter((item) => !replacedEntries.includes(item))
      const position = entries
        .peek()
        .findIndex((item) => replacedEntries.includes(item))
      remaining.splice(position < 0 ? remaining.length : position, 0, entry)
      entries.value = remaining
      // The editor may have changed or closed while the installation was
      // saving. Only a snapshot can still use the build we started with.
      await reconcile(entry, source)
      return undefined
    })

  // Approval belongs to the exact build shown in Settings. A stale button
  // cannot authorize a replacement that happens to have the same ID.
  function approve(entry: InstalledPlugin, review: PendingApproval) {
    return enqueue(async () => {
      if (entry.review.peek() !== review)
        return new Error('The plugin changed. Review its current permissions.')
      const failed = await save({
        ...snapshot.preferences,
        installations: snapshot.preferences.installations.map((item) =>
          item.id === entry.installation.id
            ? { ...item, grants: review.permissions }
            : item
        ),
      })
      if (failed || disposed) return failed
      if (entry.review.peek() !== review)
        return new Error('The plugin changed during approval.')
      await reconcile(entry, review.source)
      return undefined
    })
  }

  const settings: InstalledPluginSettings = {
    entries: computed(() =>
      entries.value.map((entry) => {
        const { id, pluginId, name, version, description, enabled, grants } =
          entry.installation
        const review = entry.review.value
        return {
          installation: {
            id,
            pluginId,
            name,
            version,
            description,
            enabled,
            provides: entry.installation.provides,
            requires: entry.installation.requires,
            source: entry.installation.source,
          },
          grants,
          settingsPage: entry.settingsPage,
          settingsValues: entry.settingsValues,
          running: entry.session.running.value && !entry.issue.value,
          status: entry.status.value,
          failedAction: entry.failedAction.value,
          review: review && {
            missing: review.missing,
            approve: () => approve(entry, review),
          },
        }
      })
    ),
    ready,
    busy,
    error,
    restore,
    setEnabled: (id: InstallationId, enabled: boolean) => {
      if (!enabled) return stopAndSave(id, 'disable')
      return enqueue(async () => {
        const entry = find(id)
        if (!entry) return new Error('Plugin installation was removed.')
        const failed = await save({
          ...snapshot.preferences,
          installations: snapshot.preferences.installations.map((item) =>
            item.id === id ? { ...item, enabled } : item
          ),
        })
        if (failed || disposed) return failed
        entry.suspended = false
        entry.issue.value = undefined
        await reconcile(entry)
        return undefined
      })
    },
    retry: (id: InstallationId) => {
      const failed = find(id)?.failedAction.peek()
      if (failed) return stopAndSave(id, failed)
      return enqueue(async () => {
        const entry = find(id)
        if (!entry) return new Error('Plugin installation was removed.')
        await reconcile(entry)
        return undefined
      })
    },
    revokePermissions: (id: InstallationId) =>
      stopAndSave(id, 'revoke permissions'),
    uninstall: (id: InstallationId) => stopAndSave(id, 'uninstall'),
    setSetting: (id: InstallationId, key: string, value: SettingValue) =>
      enqueue(async () => {
        const entry = find(id)
        const page = entry?.settingsPage.peek()
        if (
          !entry ||
          entry.suspended ||
          !page ||
          !Object.hasOwn(page.fields, key)
        )
          return new Error('This setting is not active for the installation.')
        if (!acceptsSettingValue(page.fields[key], value))
          return new Error('The value does not match the declared setting.')
        const previous = entry.settingsValues.peek()
        return save({
          ...snapshot.preferences,
          settings: [
            ...snapshot.preferences.settings.filter(
              (item) => item.installationId !== id
            ),
            { installationId: id, values: { ...previous, [key]: value } },
          ],
        })
      }),
    resetSetting: (id: InstallationId, key?: string) =>
      enqueue(async () => {
        const entry = find(id)
        if (!entry) return new Error('Plugin installation was removed.')
        const previous = entry.settingsValues.peek()
        const remaining =
          key === undefined
            ? {}
            : Object.fromEntries(
                Object.entries(previous).filter(([name]) => name !== key)
              )
        return save({
          ...snapshot.preferences,
          settings: [
            ...snapshot.preferences.settings.filter(
              (item) => item.installationId !== id
            ),
            ...(Object.keys(remaining).length
              ? [{ installationId: id, values: remaining }]
              : []),
          ],
        })
      }),
  }

  return {
    checkInstall,
    checkRequirements,
    settings,
    install,
    restore,
    updateDevelopment: (
      path: string,
      source: PluginSource | Error,
      owner: symbol
    ) => {
      // Reinserting moves this editor to the end, where currentBuffer looks first.
      buffers.delete(owner)
      buffers.set(owner, { path, source })
      refreshDevelopment(path)
    },
    releaseDevelopment: (owner: symbol) => {
      const buffer = buffers.get(owner)
      if (!buffer) return
      const active = currentBuffer(buffer.path) === buffer
      buffers.delete(owner)
      if (active) refreshDevelopment(buffer.path, true)
    },
    dispose: async () => {
      stopWatching()
      disposed = true
      unsubscribe?.()
      unsubscribe = undefined
      buffers.clear()
      for (const entry of entries.peek()) {
        suspend(entry)
      }
      await Promise.all(entries.peek().map((entry) => entry.session.dispose()))
      await pending
      await Promise.all(background)
    },
    // A restore can start sessions and a storage notification can queue another
    // restore. Wait until this account's work stops growing.
    settled: async () => {
      let previous: Promise<Error | undefined>
      do {
        previous = pending
        await pending
        await Promise.all(background)
        await Promise.all(
          entries.peek().map((entry) => entry.session.settled())
        )
      } while (previous !== pending || background.size > 0)
    },
  }
}

export type PluginInstallations = ReturnType<typeof createPluginInstallations>

type InstallationChange = Promise<Error | undefined>

// Settings observes installation decisions, never the VM or the source text.
// An approval action is available only for a supported, still-pending request.
export interface InstalledPluginSettings {
  entries: ReadonlySignal<
    readonly {
      installation: Readonly<
        Pick<
          PluginInstallation,
          | 'id'
          | 'pluginId'
          | 'name'
          | 'version'
          | 'description'
          | 'enabled'
          | 'source'
          | 'provides'
          | 'requires'
        >
      >
      grants: PluginInstallation['grants']
      settingsPage: InstalledPlugin['settingsPage']
      settingsValues: InstalledPlugin['settingsValues']
      running: boolean
      status: string
      failedAction: StopAction | undefined
      review:
        | {
            missing: PluginInstallation['grants']
            approve: () => InstallationChange
          }
        | undefined
    }[]
  >
  ready: ReadonlySignal<boolean>
  busy: ReadonlySignal<boolean>
  error: ReadonlySignal<Error | undefined>
  restore: () => InstallationChange
  setEnabled: (id: InstallationId, enabled: boolean) => InstallationChange
  retry: (id: InstallationId) => InstallationChange
  revokePermissions: (id: InstallationId) => InstallationChange
  uninstall: (id: InstallationId) => InstallationChange
  setSetting: (
    id: InstallationId,
    key: string,
    value: SettingValue
  ) => InstallationChange
  resetSetting: (id: InstallationId, key?: string) => InstallationChange
}

import {
  computed,
  signal,
  type Signal,
  type ReadonlySignal,
} from '@preact/signals-core'
import {
  createManagedPluginSnapshot,
  emptyPluginPreferences,
  isPluginPermission,
  type ManagedPluginSnapshot,
  type PluginInstallation,
  type PluginPermission,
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

type StopAction = 'disable' | 'revoke permissions' | 'uninstall'
// A snapshot keeps the reviewed text. A development link follows edits, so
// each new build must still match the plugin ID and fit the saved grants.
export type InstallationTarget =
  | { kind: 'snapshot' }
  | { kind: 'development'; path: string }

// Settings needs to distinguish what the account saved from what can run now.
// For example, a failed disable write leaves the saved record enabled while
// the session stays stopped. failedAction lets the user retry that write.
export interface InstalledPlugin {
  failedAction: Signal<StopAction | undefined>
  installation: PluginInstallation
  session: PluginSession
  review: Signal<PluginSource | undefined>
  granted: Signal<readonly PluginPermission[]>
  issue: Signal<string | undefined>
  status: ReadonlySignal<string>
  suspended: boolean
  epoch: number
}

/** Manage one account's installations. Rebuild sessions from saved decisions on each restore. */
export function createPluginInstallations({
  storage,
  readSource,
  publish,
  notify,
}: {
  storage: () => Promise<PluginStorage>
  readSource: (path: string) => Promise<string>
  publish: (
    id: string,
    runtime: PluginRuntime | undefined,
    source?: PluginSource,
    grants?: ReadonlySet<string>
  ) => Promise<Error | undefined>
  notify: (message: string) => void
}) {
  const entries = signal<readonly InstalledPlugin[]>([])
  const ready = signal(false)
  const error = signal<Error | undefined>(undefined)
  const busy = signal(false)
  let snapshot: PluginPreferencesSnapshot = {
    preferences: emptyPluginPreferences(),
    token: null,
  }
  let store: PluginStorage | undefined
  let unsubscribe: (() => void) | undefined
  let storeGeneration = 0
  const background = new Set<Promise<void>>()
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
    if (!ready.peek() || !store)
      return new Error('Installed plugins have not loaded.')
    const saved = await store.save(preferences, snapshot.token, source)
    if (isErr(saved)) return saved
    snapshot = saved
    for (const entry of entries.peek()) {
      const installation = saved.preferences.installations.find(
        (item) => item.id === entry.installation.id
      )
      if (installation) entry.installation = installation
      entry.granted.value =
        saved.preferences.grants.find(
          (grant) => grant.installationId === entry.installation.id
        )?.permissions ?? []
    }
    entries.value = [...entries.peek()]
    return undefined
  }
  const makeEntry = (installation: PluginInstallation): InstalledPlugin => {
    const session = createPluginSession(
      (runtime, source, grants) =>
        publish(installation.id, runtime, source, grants),
      notify
    )
    const issue = signal<string | undefined>(undefined)
    const failedAction = signal<StopAction | undefined>(undefined)
    return {
      failedAction,
      installation,
      session,
      issue,
      status: computed(() =>
        failedAction.value
          ? `Stopped. Could not ${failedAction.value}. Retry to save this change before restarting ZDS.`
          : (issue.value ?? session.status.value)
      ),
      review: signal<PluginSource | undefined>(undefined),
      granted: signal<readonly PluginPermission[]>(
        snapshot.preferences.grants.find(
          (grant) => grant.installationId === installation.id
        )?.permissions ?? []
      ),
      suspended: !installation.enabled,
      epoch: 0,
    }
  }
  const currentBuffer = (path: string | undefined) =>
    path
      ? [...buffers.values()].reverse().find((buffer) => buffer.path === path)
          ?.source
      : undefined
  const find = (id: string) =>
    entries.peek().find((entry) => entry.installation.id === id)
  // A saved installation can outlive its source. Keep it visible if loading
  // fails so the user can retry or remove it. A newer edit or a stop increments
  // the epoch while we wait. Discard the old result before it can start code.
  const reconcile = async (
    entry: InstalledPlugin,
    supplied?: PluginSource | Error
  ) => {
    const epoch = ++entry.epoch
    const installation = entry.installation
    const storage = store
    if (disposed || !storage || entry.suspended || !installation.enabled) return
    try {
      const path =
        installation.source.kind === 'development'
          ? installation.source.path
          : undefined
      const buffer = currentBuffer(path)
      const compiled =
        supplied ??
        buffer ??
        (await compilePlugin(
          installation.source.kind === 'snapshot'
            ? await storage.readSnapshot(installation.source.reference)
            : await readSource(installation.source.path)
        ))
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
      // Keep this build in case it needs more access. The previous build may
      // still be running with its own grants while the user decides.
      entry.review.value = compiled
      const granted = new Set(
        snapshot.preferences.grants.find(
          (grant) => grant.installationId === installation.id
        )?.permissions ?? []
      )
      if (
        compiled.manifest.permissions.some(
          (permission) =>
            !isPluginPermission(permission) || !granted.has(permission)
        )
      ) {
        entry.issue.value =
          'Permission approval required. Any previous instance retains its existing grants.'
        return
      }
      entry.issue.value = undefined
      await entry.session.start(compiled, granted)
    } catch (cause) {
      if (!disposed && entry.epoch === epoch) {
        entry.review.value = undefined
        entry.issue.value = `Source unavailable: ${isErr(cause) ? cause.message : String(cause)}`
      }
    }
  }
  function suspend(entry: InstalledPlugin) {
    entry.suspended = true
    entry.epoch++
  }

  // Stop callbacks before waiting for a write. If it fails, leave this session
  // stopped. A reload or restart can still read the old grants from disk.
  function stopAndSave(id: string, action: StopAction) {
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
          : action === 'disable'
            ? preferences.installations.map((item) =>
                item.id === id ? { ...item, enabled: false } : item
              )
            : preferences.installations
      const grants =
        action === 'disable'
          ? preferences.grants
          : preferences.grants.filter((grant) => grant.installationId !== id)
      const failed = await save({
        ...preferences,
        installations,
        grants,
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
      store = await storage()
      if (disposed) return undefined
      // Another window may have revoked a grant. Stop now, even if an earlier
      // load is still waiting on storage. Its result must not restart the plugin.
      unsubscribe = store.subscribe?.(() => {
        storeGeneration++
        for (const entry of entries.peek()) {
          suspend(entry)
          void entry.session.stop().catch(reportRejection)
        }
        void restore().catch(reportRejection)
      })
      const loaded = await store.load()
      if (isErr(loaded)) return loaded
      if (disposed || generation !== storeGeneration) return undefined
      snapshot = loaded
      entries.value = loaded.preferences.installations.map(makeEntry)
      ready.value = true
      for (const entry of entries.peek()) await reconcile(entry)
      return undefined
    })
  return {
    entries,
    ready,
    error,
    busy,
    restore,
    install: (
      source: PluginSource,
      target: InstallationTarget,
      approved: ReadonlySet<string>
    ) =>
      enqueue(async () => {
        if (
          source.manifest.permissions.some(
            (permission) =>
              !isPluginPermission(permission) || !approved.has(permission)
          )
        )
          return new Error(
            'Approve the plugin permissions before installation.'
          )
        if (target.kind === 'development' && !target.path)
          return new Error(
            'Development installations require a saved source path.'
          )
        // An author can copy another plugin's ID. Use it to find what an
        // explicit reinstall replaces. Keep the first installation's command
        // namespace and replace all old grants with the new approval.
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
        const installation: PluginInstallation = {
          id: previous[0]?.id ?? crypto.randomUUID(),
          pluginId: source.manifest.id,
          name: source.manifest.name,
          ...(source.manifest.version
            ? { version: source.manifest.version }
            : {}),
          ...(source.manifest.description
            ? { description: source.manifest.description }
            : {}),
          enabled: true,
          source: installedSource,
        }
        const permissions =
          source.manifest.permissions.filter(isPluginPermission)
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
            grants: [
              ...snapshot.preferences.grants.filter(
                (grant) => !replacedIds.has(grant.installationId)
              ),
              { installationId: installation.id, permissions },
            ],
          },
          managed
        )
        if (failed || disposed) return failed
        for (const entry of replacedEntries) {
          suspend(entry)
        }
        await Promise.all(
          replacedEntries.map((entry) => entry.session.dispose())
        )
        if (disposed) return undefined
        const entry = makeEntry(installation)
        entries.value = snapshot.preferences.installations.map((item) =>
          item.id === installation.id ? entry : find(item.id)!
        )
        await reconcile(
          entry,
          target.kind === 'development'
            ? (currentBuffer(target.path) ?? source)
            : source
        )
        return undefined
      }),
    setEnabled: (id: string, enabled: boolean) => {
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
    retry: (id: string) => {
      const failed = find(id)?.failedAction.peek()
      if (failed) return stopAndSave(id, failed)
      return enqueue(async () => {
        const entry = find(id)
        if (!entry) return new Error('Plugin installation was removed.')
        await reconcile(entry)
        return undefined
      })
    },
    // The file can change while the prompt is open or while the write is in
    // progress. Check the reviewed object on both sides of the save so this
    // action cannot start a different build.
    approve: (id: string, reviewed: PluginSource) =>
      enqueue(async () => {
        const entry = find(id)
        if (!entry || entry.review.peek() !== reviewed)
          return new Error(
            'The plugin changed. Review its current permissions.'
          )
        if (
          reviewed.manifest.permissions.some(
            (permission) => !isPluginPermission(permission)
          )
        )
          return new Error('This plugin requests unsupported permissions.')
        const permissions =
          reviewed.manifest.permissions.filter(isPluginPermission)
        const failed = await save({
          ...snapshot.preferences,
          grants: [
            ...snapshot.preferences.grants.filter(
              (grant) => grant.installationId !== id
            ),
            { installationId: id, permissions },
          ],
        })
        if (failed || disposed) return failed
        if (entry.review.peek() !== reviewed)
          return new Error(
            'The source changed during approval. Review its current permissions.'
          )
        await reconcile(entry, reviewed)
        return undefined
      }),
    revokePermissions: (id: string) => stopAndSave(id, 'revoke permissions'),
    uninstall: (id: string) => stopAndSave(id, 'uninstall'),
    updateDevelopment: (
      path: string,
      source: PluginSource | Error,
      owner: symbol
    ) => {
      // Two editors can show the same path. Keep the last update first in the
      // reverse search and let each editor release only its own buffer.
      buffers.delete(owner)
      buffers.set(owner, { path, source })
      for (const entry of entries.peek()) {
        if (
          entry.installation.source.kind === 'development' &&
          entry.installation.source.path === path
        ) {
          const updating = reconcile(entry, source).catch(reportRejection)
          background.add(updating)
          void updating
            .then(() => background.delete(updating))
            .catch(reportRejection)
        }
      }
    },
    releaseDevelopment: (owner: symbol) => {
      buffers.delete(owner)
    },
    dispose: async () => {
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

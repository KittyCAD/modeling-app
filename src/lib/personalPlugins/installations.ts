import {
  reviewPlugin,
  type PendingApproval,
} from '@src/lib/personalPlugins/permissions'
import {
  newInstallationId,
  type InstallationId,
} from '@src/lib/personalPlugins/persistence'
import { routeCall } from '@src/lib/personalPlugins/broker'
import {
  computed,
  effect,
  untracked,
  signal,
  type Signal,
  type ReadonlySignal,
} from '@preact/signals-core'
import {
  createManagedPluginSnapshot,
  emptyPluginPreferences,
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
import {
  installationError,
  requirementsError,
  sameContracts,
} from '@src/lib/personalPlugins/capabilities'
import type { PluginRuntime } from '@src/lib/personalPlugins/runtime'
import type { SettingValue } from '@zoo/zds-plugin'
import type { SettingsPage } from '@src/registry/contracts/settingsPages'
import {
  acceptsSettingValue,
  readPluginSetting,
} from '@src/lib/personalPlugins/settings/schema'
import { isErr, reportRejection } from '@src/lib/trap'

type StopAction = 'disable' | 'revoke permissions' | 'uninstall'
export type InstallationTarget =
  | { kind: 'snapshot' }
  | { kind: 'development'; path: string }

export interface InstalledPlugin {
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

/** Retained installations outlive editor panes; runtime instances and resource access never persist. */
export function createPluginInstallations({
  storage,
  // A saved link identifies an editor. Only an open buffer can supply its code.
  readSource = async () =>
    Promise.reject(
      new Error('Open the linked plugin file to resume development.')
    ),
  publish,
  notify,
  getSettingsPage = () => undefined,
}: {
  storage: PluginStorage
  readSource?: (path: string) => Promise<string>
  publish: (
    id: InstallationId,
    runtime: PluginRuntime | undefined
  ) => Promise<Error | undefined>
  notify: (message: string) => void
  getSettingsPage?: (id: string) => SettingsPage | undefined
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
  const background = new Set<Promise<void>>()
  const buffers = new Map<
    symbol,
    { path: string; source: PluginSource | Error }
  >()
  let disposed = false
  let pending = Promise.resolve<Error | undefined>(undefined)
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
    const session = createPluginSession(
      (runtime) => publish(installation.id, runtime),
      notify,
      (key, contributions) =>
        readPluginSetting(
          contributions,
          key,
          snapshot.preferences.settings.find(
            (item) => item.installationId === installation.id
          )?.values
        ),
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
      settingsValues: computed(
        () =>
          values.value.find((item) => item.installationId === installation.id)
            ?.values ?? {}
      ),
      review: signal<PendingApproval | undefined>(undefined),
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
    supplied?: PluginSource | Error
  ) => {
    const epoch = ++entry.epoch
    const installation = entry.installation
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
      if (!sameContracts(compiled.manifest, installation)) {
        entry.issue.value =
          'Capability declarations changed. Reinstall to review the new contracts.'
        entry.review.value = undefined
        return
      }
      entry.review.value = undefined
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

  // Stop callbacks synchronously. If persistence fails, retry the same change
  // without ever restoring the old grants from the saved configuration.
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

  const manager = {
    entries,
    checkInstall,
    checkRequirements,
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
        const review = reviewPlugin(source, approved)
        if (review.kind !== 'approved')
          return new Error(
            'Approve the plugin permissions before installation.'
          )
        if (target.kind === 'development' && !target.path)
          return new Error(
            'Development installations require a saved source path.'
          )
        const incompatible = checkInstall(source)
        if (incompatible) return incompatible
        // Explicit reinstallation replaces one declared plugin, preserving its host-owned settings identity.
        // Older duplicate copies are retired together; their grants and settings are never merged.
        const previous = snapshot.preferences.installations.filter(
          (item) => item.pluginId === source.manifest.id
        )
        const replacedIds = new Set<string>(previous.map((item) => item.id))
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
          grants: review.permissions,
          pluginId: source.manifest.id,
          name: source.manifest.name,
          ...(source.manifest.exchange
            ? { exchange: source.manifest.exchange }
            : {}),
          ...(source.manifest.interfaces
            ? { interfaces: source.manifest.interfaces }
            : {}),
          ...(source.manifest.provides
            ? { provides: source.manifest.provides }
            : {}),
          ...(source.manifest.requires
            ? { requires: source.manifest.requires }
            : {}),
          ...(source.manifest.version
            ? { version: source.manifest.version }
            : {}),
          ...(source.manifest.description
            ? { description: source.manifest.description }
            : {}),
          enabled: true,
          source: installedSource,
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
        await Promise.all(
          replacedEntries.map((entry) => entry.session.dispose())
        )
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
        await reconcile(
          entry,
          target.kind === 'development'
            ? (currentBuffer(target.path) ?? source)
            : source
        )
        return undefined
      }),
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
    setSetting: (id: string, key: string, value: SettingValue) =>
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
        const previous =
          snapshot.preferences.settings.find(
            (item) => item.installationId === id
          )?.values ?? {}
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
    resetSetting: (id: string, key?: string) =>
      enqueue(async () => {
        if (!find(id)) return new Error('Plugin installation was removed.')
        const previous =
          snapshot.preferences.settings.find(
            (item) => item.installationId === id
          )?.values ?? {}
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
    updateDevelopment: (
      path: string,
      source: PluginSource | Error,
      owner: symbol
    ) => {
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
      const buffer = buffers.get(owner)
      buffers.delete(owner)
      if (!buffer || currentBuffer(buffer.path)) return
      for (const entry of entries.peek()) {
        const source = entry.installation.source
        if (source.kind !== 'development' || source.path !== buffer.path)
          continue
        entry.epoch++
        entry.issue.value = 'Open the linked plugin file to resume development.'
        void entry.session.stop().catch(reportRejection)
      }
    },
    dispose: async () => {
      disposed = true
      stopWatching()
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
  const settings = {
    settled: manager.settled,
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
            source: entry.installation.source,
            provides: entry.installation.provides,
            requires: entry.installation.requires,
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
    setEnabled: manager.setEnabled,
    retry: manager.retry,
    revokePermissions: manager.revokePermissions,
    uninstall: manager.uninstall,
    setSetting: manager.setSetting,
    resetSetting: manager.resetSetting,
  }
  return { ...manager, settings }
}

export type PluginInstallations = ReturnType<typeof createPluginInstallations>
export type InstalledPluginSettings = PluginInstallations['settings']

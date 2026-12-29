import type { Broker } from '@src/lib/personalPlugins/broker'
import type { ReadPluginSetting } from '@src/lib/personalPlugins/settings/schema'
import { computed, signal } from '@preact/signals-core'
import type { PluginSource } from '@src/lib/personalPlugins/source'
import {
  reviewPlugin,
  type ApprovedPlugin,
} from '@src/lib/personalPlugins/permissions'
import {
  createPluginRuntime,
  type PluginRuntime,
} from '@src/lib/personalPlugins/runtime'
import { isErr } from '@src/lib/trap'

/**
 * A session owns the commands for one running plugin. During reload, keep the
 * current runtime alive until Plankton accepts its replacement. A syntax error
 * or a rejected contribution should leave the existing commands usable.
 */
export function createPluginSession(
  // Return an error only when the registry rejected the replacement before commit.
  publish: (runtime: PluginRuntime | undefined) => Promise<Error | undefined>,
  notify: (message: string) => void,
  readSetting?: ReadPluginSetting,
  broker?: Broker
) {
  const status = signal('Stopped')
  const approval = signal<{ pluginId: string; grants: ReadonlySet<string> }>()
  const published = signal<{ source: PluginSource; runtime: PluginRuntime }>()
  let candidate: PluginRuntime | undefined
  let generation = 0
  let disposed = false
  let pending = Promise.resolve()
  const enqueue = (work: () => Promise<void>) => {
    pending = pending.then(work).catch((cause) => {
      status.value = isErr(cause) ? cause.message : String(cause)
    })
    return pending
  }
  // Starting QuickJS takes time. A later edit or stop invalidates this request
  // even if it arrives while the new runtime is starting.
  const reload = (source: PluginSource, force = false) => {
    const approved = approval.peek()
    if (!approved || disposed) return Promise.resolve()
    const revision = ++generation
    return enqueue(async () => {
      if (disposed || revision !== generation) return
      if (!force && published.peek()?.source.source === source.source) return
      if (source.manifest.id !== approved.pluginId) {
        status.value =
          'Plugin ID changed. Review access and start a new preview.'
        return
      }
      const plugin = reviewPlugin(source, approved.grants)
      if (plugin.kind !== 'approved') {
        status.value =
          'Permission changes require approval. The previous instance remains active.'
        return
      }
      status.value = 'Starting...'
      const next = await createPluginRuntime(
        plugin,
        notify,
        readSetting,
        broker
      )
      if (isErr(next)) {
        status.value = next.message
        return
      }
      if (disposed || revision !== generation) {
        next.dispose()
        return
      }
      // The registry can expose the new callbacks before publish resolves. Keep
      // both runtimes reachable so stop can revoke either set immediately.
      candidate = next
      let error: Error | undefined
      try {
        error = await publish(next)
      } catch (cause) {
        error = isErr(cause) ? cause : new Error(String(cause))
      }
      // stop() may have revoked this candidate while the registry was busy.
      if (candidate !== next) return
      candidate = undefined
      if (error) {
        next.dispose()
        status.value = error.message
        return
      }
      published.peek()?.runtime.dispose()
      published.value = { source, runtime: next }
      status.value = 'Running'
    })
  }
  return {
    status,
    running: computed(() => !!published.value),
    enabled: computed(() => !!approval.value),
    published,
    update: (source: PluginSource) => reload(source),
    start: (plugin: ApprovedPlugin) => {
      if (disposed) return Promise.resolve()
      approval.value = {
        pluginId: plugin.source.manifest.id,
        grants: new Set(plugin.permissions),
      }
      return reload(plugin.source, true)
    },
    // Removing commands can wait behind another registry change. Dispose the
    // runtimes first so a caller holding a command cannot run it in the meantime.
    stop: () => {
      approval.value = undefined
      generation++
      candidate?.dispose()
      candidate = undefined
      published.peek()?.runtime.dispose()
      published.value = undefined
      return enqueue(async () => {
        const error = await publish(undefined)
        if (error) {
          status.value = error.message
          return
        }
        status.value = 'Stopped'
      })
    },
    dispose() {
      disposed = true
      return this.stop()
    },
    settled: () => pending,
  }
}

export type PluginSession = ReturnType<typeof createPluginSession>

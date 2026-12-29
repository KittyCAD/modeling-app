import {
  reviewPlugin,
  type ApprovedPlugin,
} from '@src/lib/personalPlugins/permissions'
import type { Broker } from '@src/lib/personalPlugins/broker'
import { computed, signal } from '@preact/signals-core'
import type { PluginSource } from '@src/lib/personalPlugins/source'
import {
  createPluginRuntime,
  type PluginRuntime,
} from '@src/lib/personalPlugins/runtime'
import type { ReadPluginSetting } from '@src/lib/personalPlugins/settings/schema'
import { isErr } from '@src/lib/trap'

/** Own one runtime generation at a time, retaining the previous instance when replacement fails. */
export function createPluginSession(
  // Return an error only when the registry rejected the replacement before commit.
  publish: (runtime: PluginRuntime | undefined) => Promise<Error | undefined>,
  notify: (message: string) => void,
  readSetting?: ReadPluginSetting,
  broker?: Broker
) {
  const status = signal('Stopped')
  const enabled = signal(false)
  const published = signal<{ source: PluginSource; runtime: PluginRuntime }>()
  let latest: PluginSource | undefined
  let installed: PluginSource | undefined
  let runtime: PluginRuntime | undefined
  let candidate: PluginRuntime | undefined
  let approval: { pluginId: string; grants: ReadonlySet<string> } | undefined
  let generation = 0
  let disposed = false
  let pending = Promise.resolve()
  const enqueue = (work: () => Promise<void>) => {
    pending = pending.then(work).catch((cause) => {
      status.value = isErr(cause) ? cause.message : String(cause)
    })
    return pending
  }
  const reload = (force = false) => {
    const approved = approval
    const target = latest
    const revision = ++generation
    return enqueue(async () => {
      if (
        disposed ||
        !enabled.peek() ||
        !approved ||
        !target ||
        revision !== generation ||
        (!force && installed?.source === target.source)
      )
        return
      if (target.manifest.id !== approved.pluginId) {
        status.value =
          'Plugin ID changed. Review access and start a new preview.'
        return
      }
      const review = reviewPlugin(target, approved.grants)
      if (review.kind !== 'approved') {
        status.value =
          'Permission changes require approval. The previous instance remains active.'
        return
      }
      status.value = 'Starting...'
      const next = await createPluginRuntime(
        review,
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
      candidate = next
      let error: Error | undefined
      try {
        error = await publish(next)
      } catch (cause) {
        error = isErr(cause) ? cause : new Error(String(cause))
      }
      if (candidate !== next) return
      candidate = undefined
      if (error) {
        next.dispose()
        status.value = error.message
        return
      }
      runtime?.dispose()
      runtime = next
      installed = target
      if (enabled.peek() && !disposed)
        published.value = { source: target, runtime: next }
      status.value = 'Running'
    })
  }
  return {
    status,
    running: computed(() => !!published.value),
    enabled,
    published,
    update: (source: PluginSource) => {
      latest = source
      return enabled.peek() ? reload() : Promise.resolve()
    },
    start: (approved: ApprovedPlugin) => {
      const source = approved.source
      if (disposed) return Promise.resolve()
      latest = source
      approval = {
        pluginId: source.manifest.id,
        grants: new Set(approved.permissions),
      }
      enabled.value = true
      return reload(true)
    },
    stop: () => {
      enabled.value = false
      published.value = undefined
      approval = undefined
      generation++
      candidate?.dispose()
      candidate = undefined
      runtime?.dispose()
      return enqueue(async () => {
        const error = await publish(undefined)
        if (error) {
          status.value = error.message
          return
        }
        runtime?.dispose()
        runtime = undefined
        installed = undefined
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

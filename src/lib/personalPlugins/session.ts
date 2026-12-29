import { signal } from '@preact/signals-core'
import type { PluginSource } from '@src/lib/personalPlugins/source'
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
  publish: (
    runtime: PluginRuntime | undefined,
    source?: PluginSource,
    grants?: ReadonlySet<string>
  ) => Promise<Error | undefined>,
  notify: (message: string) => void
) {
  const status = signal('Stopped')
  const running = signal(false)
  const enabled = signal(false)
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
  // Starting QuickJS takes time. A later edit or stop invalidates this request
  // even if it arrives while the new runtime is starting.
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
      if (
        target.manifest.permissions.some(
          (permission) => !approved.grants.has(permission)
        )
      ) {
        status.value =
          'Permission changes require approval. The previous instance remains active.'
        return
      }
      status.value = 'Starting...'
      const next = await createPluginRuntime(target, approved.grants, notify)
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
        error = await publish(next, target, approved.grants)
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
      runtime?.dispose()
      runtime = next
      installed = target
      running.value = true
      status.value = 'Running'
    })
  }
  return {
    status,
    running,
    enabled,
    update: (source: PluginSource) => {
      latest = source
      return enabled.peek() ? reload() : Promise.resolve()
    },
    start: (source: PluginSource, approved: ReadonlySet<string>) => {
      if (disposed) return Promise.resolve()
      latest = source
      approval = { pluginId: source.manifest.id, grants: new Set(approved) }
      enabled.value = true
      return reload(true)
    },
    // Removing commands can wait behind another registry change. Dispose the
    // runtimes first so a caller holding a command cannot run it in the meantime.
    stop: () => {
      running.value = false
      enabled.value = false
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

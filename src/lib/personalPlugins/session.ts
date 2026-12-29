import type { ReadPluginSetting } from '@src/lib/personalPlugins/settings/schema'
import { signal } from '@preact/signals-core'
import type { ApprovedPlugin } from '@src/lib/personalPlugins/permissions'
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
  readSetting?: ReadPluginSetting
) {
  const status = signal('Stopped')
  const running = signal(false)
  let runtime: PluginRuntime | undefined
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
  const start = (plugin: ApprovedPlugin) => {
    const revision = ++generation
    return enqueue(async () => {
      if (disposed || revision !== generation) return
      status.value = 'Starting...'
      const next = await createPluginRuntime(plugin, notify, readSetting)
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
      runtime?.dispose()
      runtime = next
      running.value = true
      status.value = 'Running'
    })
  }
  return {
    status,
    running,
    start,
    // Removing commands can wait behind another registry change. Dispose the
    // runtimes first so a caller holding a command cannot run it in the meantime.
    stop: () => {
      running.value = false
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

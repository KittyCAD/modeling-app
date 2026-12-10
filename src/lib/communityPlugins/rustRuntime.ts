import { signal } from '@preact/signals-core'
import type { PluginRuntime } from '@src/lib/communityPlugins/runtime'
import type { PluginSource } from '@src/lib/communityPlugins/source'
import type { PluginPermission } from '@src/lib/communityPlugins/persistence'
import type {
  RustWorkerReply,
  RustWorkerRequest,
} from '@src/lib/communityPlugins/rustGuest'
import { isErr } from '@src/lib/trap'
import { isArray, isRecord } from '@src/lib/utils'

const START_TIMEOUT_MS = 2500
const CALL_TIMEOUT_MS = 750

export async function createRustRuntime(
  source: Extract<PluginSource, { kind: 'rust' }>,
  grants: ReadonlySet<string>,
  notify: (message: string) => void
): Promise<PluginRuntime | Error> {
  const worker = new Worker(new URL('./rustWorker.ts', import.meta.url), {
    type: 'module',
  })
  const observedPermissions = signal<
    ReadonlyMap<number, readonly PluginPermission[]>
  >(new Map())
  const pending = new Map<
    number,
    (result: { value: unknown } | Error) => void
  >()
  let stopped: Error | undefined
  let nextId = 0
  function stop(error: Error) {
    if (stopped) return
    stopped = error
    worker.terminate()
    for (const settle of pending.values()) settle(error)
  }
  worker.onmessage = ({ data }: MessageEvent<RustWorkerReply>) => {
    const settle = pending.get(data.id)
    settle?.('error' in data ? new Error(data.error) : { value: data.value })
  }
  worker.onerror = () => stop(new Error('The Rust plugin worker stopped.'))
  worker.onmessageerror = () => stop(new Error('Invalid Rust plugin reply.'))

  function request(message: RustWorkerRequest, timeout: number) {
    return new Promise<{ value: unknown } | Error>((resolve) => {
      if (stopped) {
        resolve(stopped)
        return
      }
      const timer = setTimeout(
        () =>
          stop(new Error('The Rust plugin exceeded its execution time limit.')),
        timeout
      )
      pending.set(message.id, (result) => {
        clearTimeout(timer)
        pending.delete(message.id)
        resolve(result)
      })
      try {
        worker.postMessage(message)
      } catch {
        stop(new Error('Could not send data to the Rust plugin.'))
      }
    })
  }

  const started = await request(
    { id: nextId++, bytes: new Uint8Array(source.wasm) },
    START_TIMEOUT_MS
  )
  if (isErr(started)) {
    stop(started)
    return started
  }
  if (!isArray(started.value) || started.value.length > 32) {
    const error = new Error('Expected up to 32 Rust plugin contributions.')
    stop(error)
    return error
  }
  const contributions = []
  for (const item of started.value) {
    if (
      !isRecord(item) ||
      typeof item.kind !== 'string' ||
      !('definition' in item)
    ) {
      const error = new Error('Invalid Rust plugin contribution.')
      stop(error)
      return error
    }
    if (
      item.kind !== 'command' &&
      item.kind !== 'executor' &&
      item.kind !== 'editorView'
    ) {
      const error = new Error(
        'Rust plugins support commands, document executors, and editor views.'
      )
      stop(error)
      return error
    }
    contributions.push({ kind: item.kind, definition: item.definition })
  }
  return {
    contributions,
    observedPermissions,
    hasCallback: (id) => Number.isInteger(id) && id >= 0 && id <= 0xffffffff,
    invoke: () => new Error('Rust commands run asynchronously.'),
    async invokeAsync(callback) {
      const result = await request({ id: nextId++, callback }, CALL_TIMEOUT_MS)
      if (isErr(result)) return result
      if (stopped) return stopped
      observedPermissions.value = new Map(observedPermissions.peek()).set(
        callback,
        []
      )
      if (result.value === null) return
      if (
        !isRecord(result.value) ||
        typeof result.value.notification !== 'string' ||
        result.value.notification.length > 1000
      )
        return new Error(
          'Rust commands may return one notification of up to 1000 characters.'
        )
      observedPermissions.value = new Map(observedPermissions.peek()).set(
        callback,
        ['ui.notify']
      )
      if (
        !source.manifest.permissions.includes('ui.notify') ||
        !grants.has('ui.notify')
      )
        return new Error('Permission denied: ui.notify')
      notify(result.value.notification)
    },
    invokeData: () => new Error('Rust document callbacks run asynchronously.'),
    invokeDataAsync: (callback, input) =>
      request(
        {
          id: nextId++,
          callback,
          input: JSON.stringify(input),
        },
        CALL_TIMEOUT_MS
      ),
    dispose: () => stop(new Error('The Rust plugin stopped.')),
  }
}

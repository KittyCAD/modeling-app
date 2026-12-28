import type { LocalRendererHost } from '@src/clientSideScene/localRenderer/host'
import type { KclSourceSnapshot } from '@src/lib/kcl/execution/sources'
import { createPreviewStore } from '@src/lib/kcl/previews/store'
import type { BaseUnit } from '@src/lib/settings/settingsTypes'

/** Only serializable inputs to a read-only local renderer. Each viewport owns its GPU resources. */
export interface PreviewModel {
  glb: Uint8Array<ArrayBuffer>
  members: Map<string, string[]>
  artifacts: ReturnType<LocalRendererHost['artifacts']>
  defaultPlanes: ReturnType<LocalRendererHost['defaultPlanes']>
  defaultView: ReturnType<LocalRendererHost['defaultView']>
  unit: BaseUnit
}

type Inputs = KclSourceSnapshot & { revision: string; refresh?: boolean }
type Producer<T> = (signal: AbortSignal) => Promise<T>
type Pending<T> = {
  controller: AbortController
  result: Promise<T>
  subscribers: number
}

async function digest(bytes: Uint8Array) {
  const hash = await crypto.subtle.digest('SHA-256', new Uint8Array(bytes))
  return Array.from(new Uint8Array(hash), (byte) =>
    byte.toString(16).padStart(2, '0')
  ).join('')
}

export function createPreviewCache(
  scope: string,
  store = createPreviewStore()
) {
  const lifetime = new AbortController()
  const hashes = new WeakMap<Uint8Array, Promise<string>>()

  async function keyFor(kind: string, { src, files, revision }: Inputs) {
    // Source capture copies each file. Sibling previews can share its digest.
    const sources = await Promise.all(
      [...files].map(async ([path, bytes]) => {
        const hash = hashes.get(bytes) ?? digest(bytes)
        hashes.set(bytes, hash)
        return [path, await hash]
      })
    )
    sources.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    return digest(
      new TextEncoder().encode(
        JSON.stringify([scope, kind, src, revision, sources])
      )
    )
  }

  function loader<T, Failure>(
    kind: string,
    valid: (value: unknown) => value is T,
    size: (value: T) => number
  ) {
    const pending = new Map<string, Pending<T | Failure>>()
    async function readOrCreate(
      key: string,
      signal: AbortSignal,
      produce: Producer<T | Failure>,
      refresh = false
    ) {
      const cached = refresh
        ? undefined
        : await store.read(key).catch(() => undefined)
      signal.throwIfAborted()
      if (valid(cached)) return cached
      const value = await produce(signal)
      signal.throwIfAborted()
      if (valid(value)) {
        try {
          await store.write(key, value, size(value))
        } catch {
          // A storage or serialization failure must not discard a live preview.
        }
      }
      return value
    }

    return async (
      inputs: Inputs,
      consumer: AbortSignal,
      produce: Producer<T | Failure>
    ) => {
      const signal = AbortSignal.any([consumer, lifetime.signal])
      signal.throwIfAborted()
      const key = await keyFor(kind, inputs).catch(() => undefined)
      signal.throwIfAborted()
      if (!key) return produce(signal)
      let job = pending.get(key)
      if (!job) {
        const controller = new AbortController()
        const result = readOrCreate(
          key,
          controller.signal,
          produce,
          inputs.refresh
        ).finally(() => {
          if (pending.get(key)?.controller === controller) pending.delete(key)
        })
        job = { controller, result, subscribers: 0 }
        pending.set(key, job)
      }
      const shared = job
      shared.subscribers++
      const release = () => {
        if (--shared.subscribers === 0 && pending.get(key) === shared) {
          pending.delete(key)
          shared.controller.abort()
        }
      }
      signal.addEventListener('abort', release, { once: true })
      try {
        const value = await shared.result
        signal.throwIfAborted()
        return value
      } finally {
        signal.removeEventListener('abort', release)
        if (!signal.aborted) release()
      }
    }
  }

  return {
    image: loader<Uint8Array, undefined>(
      'image',
      (value): value is Uint8Array =>
        value instanceof Uint8Array && value.length > 0,
      (value) => value.byteLength
    ),
    model: loader<PreviewModel, Error>(
      'model',
      (value): value is PreviewModel =>
        !!value &&
        typeof value === 'object' &&
        'glb' in value &&
        value.glb instanceof Uint8Array &&
        value.glb.length > 0 &&
        'members' in value &&
        value.members instanceof Map &&
        'artifacts' in value &&
        value.artifacts instanceof Map &&
        'unit' in value &&
        'defaultView' in value &&
        'defaultPlanes' in value,
      ({ glb, artifacts, members, ...view }) => {
        // Estimate structured-clone metadata too, without stringifying the GLB.
        const metadata = JSON.stringify([view, [...artifacts], [...members]])
        return glb.byteLength + metadata.length * 2
      }
    ),
    dispose: () => {
      lifetime.abort()
      store.close()
    },
  }
}

export type PreviewCache = ReturnType<typeof createPreviewCache>

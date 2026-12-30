import type { CloudStorageService } from '@src/lib/cloudProjects/registry/contract'
import {
  digest,
  model,
  snapshot,
  type PreviewFormat,
} from '@src/lib/kcl/previews/artifacts'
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

export function createPreviewCache(
  scope: string,
  store = createPreviewStore(),
  artifactsFor?: CloudStorageService['artifactsFor']
) {
  const lifetime = new AbortController()
  const hashes = new WeakMap<Uint8Array, Promise<string>>()

  async function keyFor(kind: string, { src, files, revision }: Inputs) {
    // Source capture copies each file. Sibling previews can share its digest.
    const sources = await Promise.all(
      [...files].map(async ([path, bytes]) => {
        const hash = hashes.get(bytes) ?? digest(bytes)
        hashes.set(bytes, hash)
        return [path, await hash] as const
      })
    )
    sources.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    const key = await digest(
      new TextEncoder().encode(
        JSON.stringify([scope, kind, src, revision, sources])
      )
    )
    async function remote() {
      const project = artifactsFor?.(src, new Map(sources))
      // Zoo generates the saved entrypoint. Only publish Explorer's independent parts.
      if (!project || project.isEntrypoint) return
      const files = await project.list(lifetime.signal)
      if (!files) return
      // The version already pins the source bytes. Only use project-relative paths
      // so the same artifact can be opened from a different mount.
      const hash = await digest(
        new TextEncoder().encode(
          JSON.stringify([
            'assembly-v1',
            kind,
            project.source,
            revision,
            [...project.inputs.values()].sort(),
          ])
        )
      )
      return { project, name: 'assembly-' + hash, files }
    }
    return { key, remote }
  }

  function loader<T, Failure>(
    kind: string,
    format: PreviewFormat<T>,
    valid: (value: unknown) => value is T,
    size: (value: T) => number
  ) {
    const pending = new Map<string, Pending<T | Failure>>()
    async function readOrCreate(
      { key, remote }: Awaited<ReturnType<typeof keyFor>>,
      signal: AbortSignal,
      produce: Producer<T | Failure>,
      refresh = false
    ) {
      const cached = refresh
        ? undefined
        : await store.read(key).catch(() => undefined)
      signal.throwIfAborted()
      if (valid(cached)) return cached
      let source = refresh ? undefined : await remote().catch(() => undefined)
      signal.throwIfAborted()
      let restored: T | undefined
      if (source) {
        try {
          restored = await format.read(
            source,
            AbortSignal.any([signal, AbortSignal.timeout(10000)])
          )
        } catch {
          // Don't append immutable outputs after a failed download.
          source = undefined
        }
      }
      signal.throwIfAborted()
      const value = restored ?? (await produce(signal))
      signal.throwIfAborted()
      if (valid(value)) {
        if (source && !restored) {
          void format
            .write(
              source,
              value,
              AbortSignal.any([lifetime.signal, AbortSignal.timeout(30000)])
            )
            .catch(() => {})
        }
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
      const entry = await keyFor(kind, inputs).catch(() => undefined)
      signal.throwIfAborted()
      if (!entry) return produce(signal)
      const { key } = entry
      let job = pending.get(key)
      if (!job) {
        const controller = new AbortController()
        const result = readOrCreate(
          entry,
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
      snapshot,
      (value): value is Uint8Array =>
        value instanceof Uint8Array && value.length > 0,
      (value) => value.byteLength
    ),
    model: loader<PreviewModel, Error>(
      'model',
      model,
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

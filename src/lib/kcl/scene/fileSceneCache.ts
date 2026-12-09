import type { KclManager } from '@src/lang/KclManager'
import { captureExportReplay } from '@src/lib/exportReplay'
import { jsAppSettings } from '@src/lib/settings/settingsUtils'
import type { BodyProperties } from '@src/registry/extensions/engineScene/localSceneMeasurements'

export interface CachedViewport {
  glb: Uint8Array<ArrayBuffer> | null
  bodyProperties: ReadonlyMap<string, BodyProperties>
}

const maxEntries = 8
const maxPayloadBytes = 128 * 1024 * 1024

/** Keep only completed scenes, with an LRU bound on retained binary data. */
export class FileSceneCache<
  T extends {
    viewport: CachedViewport
    storedSketch?: Uint8Array<ArrayBuffer>
  },
> {
  private readonly entries = new Map<string, T>()

  get(key: string) {
    const entry = this.entries.get(key)
    if (entry) {
      this.entries.delete(key)
      this.entries.set(key, entry)
    }
    return entry
  }

  set(key: string, entry: T) {
    const size = (value: T) =>
      (value.viewport.glb?.byteLength ?? 0) +
      (value.storedSketch?.byteLength ?? 0)
    if (size(entry) > maxPayloadBytes) return
    this.entries.delete(key)
    this.entries.set(key, entry)
    let total = Array.from(this.entries.values()).reduce(
      (bytes, value) => bytes + size(value),
      0
    )
    for (const [oldKey, value] of this.entries) {
      if (this.entries.size <= maxEntries && total <= maxPayloadBytes) break
      this.entries.delete(oldKey)
      total -= size(value)
    }
  }
}

/** Export replay already resolves transitive KCL and imported CAD dependencies. */
export async function fingerprintFileScene(manager: KclManager) {
  const project = manager.systemDeps.projectPath.peek()
  const modeling = jsAppSettings(manager.systemDeps.settings).settings?.modeling
  const executionRevision =
    manager.systemDeps.kclExecutionSettings.executeRevision.peek()
  const { sources, kclVersion } = await captureExportReplay(manager)
  const hashes = await Promise.all(
    [...sources.files].map(async ([path, bytes]) => {
      const hash = await crypto.subtle.digest('SHA-256', new Uint8Array(bytes))
      return [path, Array.from(new Uint8Array(hash)).join(',')]
    })
  )
  hashes.sort(([left], [right]) => left.localeCompare(right))
  const identity = JSON.stringify([
    1, // Persisted viewport and sketch snapshot format.
    project,
    sources.src,
    modeling,
    executionRevision,
    kclVersion,
    hashes,
  ])
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(identity)
  )
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, '0')
  ).join('')
}

import type { Diagnostic } from '@codemirror/lint'
import type { KclVersion } from '@rust/kcl-lib/bindings/KclVersion'
import type { Node } from '@rust/kcl-lib/bindings/Node'
import type { ExecState, Program } from '@src/lang/wasm'
import type { KclSettingsAnnotation } from '@src/lib/settings/settingsTypes'
import type { CachedViewport } from '@src/lib/kcl/scene/fileSceneCache'
import { PersistentFileSceneCache } from '@src/lib/kcl/scene/persistentFileSceneCache'

export interface FileSceneRevision {
  viewport: CachedViewport
  state: ExecState
  ast: Node<Program>
  fileSettings: KclSettingsAnnotation
  programVersion: KclVersion | null
  logs: string[]
  diagnostics: Diagnostic[]
}

interface EncodedBytes {
  bytes: Uint8Array<ArrayBuffer>
  gzip: boolean
}

interface StoredRevision {
  version: number
  metadata: EncodedBytes
  glb: EncodedBytes | null
  sketch: EncodedBytes
}

const STORED_REVISION_VERSION = 1
const storage = new PersistentFileSceneCache<StoredRevision>()
const writes = new Map<string, Promise<void>>()

async function encode(bytes: Uint8Array<ArrayBuffer>): Promise<EncodedBytes> {
  if (typeof CompressionStream === 'undefined') return { bytes, gzip: false }
  const compressed = new Uint8Array(
    await new Response(
      new Blob([bytes]).stream().pipeThrough(new CompressionStream('gzip'))
    ).arrayBuffer()
  )
  return compressed.length < bytes.length
    ? { bytes: compressed, gzip: true }
    : { bytes, gzip: false }
}

async function decode({ bytes, gzip }: EncodedBytes) {
  return gzip
    ? new Uint8Array(
        await new Response(
          new Blob([bytes])
            .stream()
            .pipeThrough(new DecompressionStream('gzip'))
        ).arrayBuffer()
      )
    : bytes
}

export function persistFileScene(
  key: string,
  entry: FileSceneRevision,
  sketch: Promise<Uint8Array<ArrayBuffer>>
) {
  const write = (async () => {
    const { viewport, diagnostics, ...rest } = entry
    const metadata = new TextEncoder().encode(
      JSON.stringify({
        ...rest,
        diagnostics: diagnostics.map(
          ({ actions, ...diagnostic }) => diagnostic
        ),
        bodyProperties: [...viewport.bodyProperties],
        state: {
          ...entry.state,
          artifactGraph: [...entry.state.artifactGraph],
        },
      })
    )
    const sketchBytes = await sketch
    if (!sketchBytes.length) return
    const [encodedMetadata, glb, encodedSketch] = await Promise.all([
      encode(metadata),
      viewport.glb ? encode(viewport.glb) : null,
      encode(sketchBytes),
    ])
    await storage.put(
      key,
      {
        version: STORED_REVISION_VERSION,
        metadata: encodedMetadata,
        glb,
        sketch: encodedSketch,
      },
      encodedMetadata.bytes.length +
        (glb?.bytes.length ?? 0) +
        encodedSketch.bytes.length
    )
  })().catch(() => {})
  writes.set(key, write)
  void write.finally(() => {
    if (writes.get(key) === write) writes.delete(key)
  })
  return write
}

export async function readPersistedFileScene(key: string) {
  await writes.get(key)
  const stored = await storage.get(key)
  if (stored?.version !== STORED_REVISION_VERSION) return
  try {
    const [metadata, glb, sketch] = await Promise.all([
      decode(stored.metadata),
      stored.glb ? decode(stored.glb) : null,
      decode(stored.sketch),
    ])
    const { bodyProperties, state, ...rest } = JSON.parse(
      new TextDecoder().decode(metadata)
    )
    const entry: FileSceneRevision = {
      ...rest,
      state: { ...state, artifactGraph: new Map(state.artifactGraph) },
      viewport: { glb, bodyProperties: new Map(bodyProperties) },
    }
    return { entry, sketch }
  } catch {
    await storage.delete(key)
  }
}

export async function touchPersistedFileScene(key: string) {
  await writes.get(key)
  await storage.touch(key)
}

import type { KclVersion } from '@rust/kcl-lib/bindings/KclVersion'
import { visualGltfFormat } from '@src/clientSideScene/localRenderer/modelExport'
import { getKclLanguageVersion } from '@src/lang/kclLanguageVersion'
import fsZds from '@src/lib/fs-zds'
import type { AssemblyGraph } from '@src/lib/assemblyInstructions/importGraph'
import type { openKclGeometryExecution } from '@src/lib/kcl/scene/open'
import { isErr } from '@src/lib/trap'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'

type OpenGeometry = (
  version: KclVersion,
  signal: AbortSignal,
  disconnected: (error: Error) => void
) => ReturnType<typeof openKclGeometryExecution>

// Reuse an export across guide steps while the project sources and settings match.
type Preview = { bytes: Uint8Array; members: Map<string, string[]> }
const cache = new Map<string, Preview>()
const cacheLimit = 96 * 1024 * 1024
let cacheBytes = 0
function remember(key: string, preview: Preview) {
  const { bytes } = preview
  if (bytes.length > cacheLimit) return
  cacheBytes -= cache.get(key)?.bytes?.length ?? 0
  cache.set(key, preview)
  cacheBytes += bytes.length
  while (cacheBytes > cacheLimit || cache.size > 2048) {
    const oldest = cache.keys().next().value!
    cacheBytes -= cache.get(oldest)?.bytes?.length ?? 0
    cache.delete(oldest)
  }
}

async function fingerprint(bytes: Uint8Array) {
  const hash = await crypto.subtle.digest('SHA-256', bytes.slice())
  return [...new Uint8Array(hash)]
    .map((n) => n.toString(16).padStart(2, '0'))
    .join('')
}

export async function loadAssemblyPreview(
  graph: AssemblyGraph,
  wasm: ModuleType,
  configuration: object,
  openGeometry: OpenGeometry,
  signal: AbortSignal
): Promise<Preview | Error> {
  const { root, modules, buffers, snapshot } = graph
  const files = new Map<string, Uint8Array>()
  const fingerprints = await Promise.all(
    [...new Set([...modules.keys(), ...buffers])].map(async (path) => {
      const bytes = snapshot.files.get(path)
      if (bytes) files.set(path, bytes)
      return [path, bytes && (await fingerprint(bytes))]
    })
  )
  signal.throwIfAborted()
  for (const module of modules.values()) {
    if (module.error) return new Error(module.path + ': ' + module.error)
  }
  const key = JSON.stringify([root, configuration, fingerprints])
  const cached = cache.get(key)
  if (cached) {
    cache.delete(key)
    cache.set(key, cached)
    return cached
  }
  const version = getKclLanguageVersion(
    new TextDecoder().decode(files.get(root)),
    wasm
  )
  if (isErr(version)) return version
  let disconnected: Error | undefined
  const scene = await openGeometry(version, signal, (error) => {
    disconnected = error
  })
  if (isErr(scene)) return scene
  try {
    signal.throwIfAborted()
    const [hasGeometry, moduleIds] = await scene.runtime.executePreview(
      { src: root, files },
      configuration
    )
    signal.throwIfAborted()
    if (!hasGeometry) return new Error('The assembly contains no solids.')
    const exported = await scene.runtime.exportModel({
      ...visualGltfFormat,
      extras: ['geometry_uuids'],
    })
    signal.throwIfAborted()
    const bytes = exported?.find((file) => file.name.endsWith('.glb'))?.contents
    if (!bytes) return new Error('The engine returned no GLB')
    const members = new Map(
      Object.entries(moduleIds).map(([name, ids]) => [fsZds.join(name), ids])
    )
    const preview = { bytes, members }
    remember(key, preview)
    return preview
  } catch (error) {
    signal.throwIfAborted()
    return disconnected ?? (isErr(error) ? error : new Error(String(error)))
  } finally {
    await scene.dispose()
  }
}

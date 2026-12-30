import { getKclVersion } from '@src/lang/wasm'
import type { PreviewCache } from '@src/lib/kcl/previews/cache'
import { readImportGraph } from '@src/lib/kcl/assemblyMap/importGraph'
import {
  createPartPreview,
  createModelLoader,
} from '@src/lib/kcl/assemblyMap/partPreview'
import {
  createImageLoader,
  createThumbnailCapture,
  type VerticalResult,
} from '@src/lib/kcl/assemblyMap/vertical'
import type { KclSourceSnapshot } from '@src/lib/kcl/execution/sources'
import type { SceneExecutionSettings } from '@src/lib/kcl/scene/executionSettings'
import { isErr } from '@src/lib/trap'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import type { SettingsRegistryService } from '@src/registry/contracts/settings'

export async function loadVertical({
  signal,
  cache,
  drafts,
  read,
  previews,
  wasmPromise,
  nativeSettings,
  getSettings,
  getToken,
}: {
  signal: AbortSignal
  cache?: PreviewCache
  drafts: KclSourceSnapshot | Promise<KclSourceSnapshot | Error>
  read?: (path: string, draft?: Uint8Array) => Promise<Uint8Array>
  previews: Promise<VerticalResult['index']>
  wasmPromise: Promise<ModuleType>
  nativeSettings: SceneExecutionSettings
  getSettings: () => SettingsRegistryService
  getToken: () => string | undefined
}): Promise<VerticalResult | Error> {
  const configuration = nativeSettings.configuration.peek()
  const execution = nativeSettings.executeRevision.peek()
  const streamed = nativeSettings.streamedRevision.peek()
  const [snapshot, wasm, index] = await Promise.all([
    drafts,
    wasmPromise,
    previews,
  ])
  if (isErr(snapshot)) return snapshot
  const graph = await readImportGraph(snapshot, wasm, signal, read)
  const revisions = cache && {
    assets: cache,
    execution: JSON.stringify([getKclVersion(wasm), execution]),
    streamed,
  }
  const data = { graph, wasm, configuration, cache: revisions }
  const loadModel = createModelLoader(
    data,
    nativeSettings,
    getSettings,
    getToken
  )
  return {
    graph,
    sceneInputs: { cache, wasm, execution },
    index,
    getSettings,
    loadModel,
    openPart: createPartPreview(wasm, getSettings, loadModel),
    load: createImageLoader({
      index,
      render: createThumbnailCapture(data, getSettings, getToken),
    }),
  }
}

import { effect, signal, untracked } from '@preact/signals-core'
import type { ArtifactGraph as RustArtifactGraph } from '@rust/kcl-lib/bindings/Artifact'
import { artifactGraphFromRust, type ArtifactGraph } from '@src/lang/wasm'
import { getCodeRefsByArtifactId } from '@src/lang/std/artifactGraph'
import type { CloudStorageService } from '@src/lib/cloudProjects/registry/contract'
import fsZds from '@src/lib/fs-zds'
import { getRelativePathIfContained } from '@src/lib/paths'
import { isRecord } from '@src/lib/utils'

export interface SavedKclScene {
  glb: ArrayBuffer
  artifacts: ArtifactGraph
  filenames: Readonly<Record<string, unknown>>
}

type SavedSceneState =
  | { type: 'loading' }
  | { type: 'live'; previousScene?: SavedKclScene }
  | { type: 'saved'; scene: SavedKclScene }

function decodeSavedScene(
  glb: ArrayBuffer,
  graph: unknown,
  filenames: SavedKclScene['filenames']
): SavedKclScene | Error {
  const header = new DataView(glb)
  if (
    glb.byteLength < 20 ||
    header.getUint32(0, true) !== 0x46546c67 ||
    header.getUint32(4, true) !== 2 ||
    header.getUint32(8, true) !== glb.byteLength ||
    !isRecord(graph) ||
    !isRecord(graph.map) ||
    !Number.isSafeInteger(graph.itemCount) ||
    !Object.values(graph.map).every(
      (entry) => isRecord(entry) && typeof entry.type === 'string'
    )
  )
    return new Error('Invalid saved model or artifact graph.')

  return {
    glb,
    artifacts: artifactGraphFromRust(graph as unknown as RustArtifactGraph),
    filenames,
  }
}

export function savedSceneSourceLocation(
  scene: SavedKclScene,
  entityId: string,
  root: string,
  entrypoint: string
) {
  for (const { range } of getCodeRefsByArtifactId(entityId, scene.artifacts) ??
    []) {
    if (
      !range ||
      !range.every(Number.isSafeInteger) ||
      range[0] < 0 ||
      range[1] <= range[0]
    )
      continue
    const filename = scene.filenames[range[2]]
    if (!isRecord(filename)) continue
    if (filename.type === 'Main') return { path: entrypoint, range }
    if (filename.type !== 'Local' || typeof filename.value !== 'string')
      continue
    const path = fsZds.resolve(root, filename.value)
    if (getRelativePathIfContained(root, path)) return { path, range }
  }
}

/** Own a single attempt to display the saved entrypoint for this Modeling view. */
export function openSavedKclScene({
  cloud,
  projectId,
  source,
  projectSignal,
  readInput,
  getLibraryVersion,
  canReuse = async () => true,
  canRetain = () => true,
}: {
  cloud: Pick<
    CloudStorageService,
    'pathFor' | 'savedSceneFor' | 'subscribeProjectChanges'
  >
  projectId: string
  source: string
  projectSignal: AbortSignal
  readInput: () => readonly unknown[]
  getLibraryVersion: () => Promise<string>
  canReuse?: () => Promise<boolean>
  canRetain?: () => boolean
}) {
  const candidate = cloud.savedSceneFor(projectId, source)
  if (!candidate || projectSignal.aborted) return

  const state = signal<SavedSceneState>({ type: 'loading' })
  const input = untracked(readInput)
  const started = performance.now()
  let displayed = false
  const lifetime = new AbortController()
  const isCurrent = () =>
    !lifetime.signal.aborted &&
    !projectSignal.aborted &&
    candidate.isCurrent() &&
    readInput().every((value, index) => Object.is(value, input[index]))
  const fallBack = () => {
    const current = state.peek()
    if (current.type === 'live') return
    dispose()
    state.value = {
      type: 'live',
      previousScene:
        current.type === 'saved' && displayed && canRetain()
          ? current.scene
          : undefined,
    }
  }
  const releasePreview = () => {
    dispose()
    state.value = { type: 'live' }
  }
  const stopProjectChanges = cloud.subscribeProjectChanges((id) => {
    if (id === projectId && !isCurrent()) fallBack()
  })
  projectSignal.addEventListener('abort', releasePreview, { once: true })
  const timeout = setTimeout(fallBack, 10_000)
  const stopWatching = effect(() => {
    if (!isCurrent()) queueMicrotask(fallBack)
  })
  function dispose() {
    if (lifetime.signal.aborted) return
    lifetime.abort()
    stopWatching()
    stopProjectChanges()
    projectSignal.removeEventListener('abort', releasePreview)
    clearTimeout(timeout)
  }

  void (async () => {
    const [libraryVersion, reusable] = await Promise.all([
      getLibraryVersion(),
      canReuse(),
    ])
    if (!reusable || !isCurrent()) {
      fallBack()
      return
    }
    const downloadStarted = performance.now()
    const pair = await candidate.load(libraryVersion, lifetime.signal)
    if (!pair || !isCurrent()) {
      fallBack()
      return
    }
    performance.measure('Saved scene artifact download', {
      start: downloadStarted,
    })
    const scene = decodeSavedScene(pair.glb, pair.graph, pair.filenames)
    if (scene instanceof Error) return Promise.reject(scene)
    state.value = { type: 'saved', scene }
  })().catch((error: unknown) => {
    if (lifetime.signal.aborted) return
    console.warn(
      'Could not display the saved scene. Loading the live model.',
      error
    )
    fallBack()
  })

  return {
    state,
    isCurrent,
    canRetain,
    entrypoint: source,
    root: cloud.pathFor(projectId),
    fallBack,
    releasePreview,
    dispose,
    firstFrame: () => {
      const current = state.peek()
      if (current.type !== 'saved' || displayed) return
      if (!isCurrent()) {
        fallBack()
        return
      }
      clearTimeout(timeout)
      displayed = true
      performance.measure('Saved scene first frame', {
        start: started,
      })
    },
  }
}

export type SavedKclSceneOpening = NonNullable<
  ReturnType<typeof openSavedKclScene>
>

import { legacyLocalRendererHost } from '@src/clientSideScene/localRenderer/legacyHost'
import { visualGltfFormat } from '@src/clientSideScene/localRenderer/modelExport'
import type { KclManager } from '@src/lang/KclManager'
import type { ExecState } from '@src/lang/wasm'
import { instructionPartOwners } from '@src/lib/assemblyInstructions/execute'
import fsZds from '@src/lib/fs-zds'

// Only a guide that actually reads a live scene retains its export.
const guideExports = new WeakMap<ExecState, Uint8Array>()

export async function currentAssemblyGeometry(
  activeEditor: () => KclManager | null | undefined,
  entry: string,
  read: (path: string, signal: AbortSignal) => Promise<Uint8Array>,
  signal: AbortSignal
) {
  const manager = activeEditor()
  if (!manager || manager.path !== entry) return
  signal.throwIfAborted()
  if (manager.isExecuting) {
    const finished = Promise.withResolvers<undefined>()
    const stop = manager.isExecutingSignal.subscribe((running) => {
      if (!running) finished.resolve(undefined)
    })
    const abort = () => finished.reject(signal.reason)
    signal.addEventListener('abort', abort, { once: true })
    try {
      await finished.promise
    } finally {
      stop()
      signal.removeEventListener('abort', abort)
    }
  }
  const state = manager.execState
  const generation = state.engineSceneGeneration
  const session = manager.engineCommandManager.engineSessionId
  const isCurrent = () =>
    activeEditor() === manager &&
    manager.path === entry &&
    manager.execState === state &&
    generation === manager.engineSceneGenerationSignal.peek() &&
    manager.engineCommandManager.engineSessionId === session &&
    manager.engineCommandManager.isReady &&
    !manager.isExecuting &&
    !manager.executeIsStale &&
    !manager.hasErrors() &&
    manager.code === manager.lastSuccessfulCode
  if (generation === null || !isCurrent()) return

  const assembly = await manager.rustContext.currentAssembly(entry, generation)
  signal.throwIfAborted()
  if (!assembly || !isCurrent()) return
  // An imported part or glTF buffer can change while the entry's text stays identical.
  for (const [path, expected] of Object.entries(assembly.hashes)) {
    const contents = await read(fsZds.join(path), signal)
    const hash = new Uint8Array(
      await crypto.subtle.digest('SHA-256', contents.slice())
    )
    if (!hash.every((byte, i) => byte === expected[i])) return
  }
  signal.throwIfAborted()
  if (!isCurrent()) return
  let bytes =
    guideExports.get(state) ??
    manager.sceneInfra.localRenderer?.getCurrentModelBytes()
  if (!bytes) {
    const files = await legacyLocalRendererHost(manager).exportModel({
      ...visualGltfFormat,
      extras: ['geometry_uuids'],
    })
    bytes = files?.find((file) => file.name.endsWith('.glb'))?.contents
  }
  signal.throwIfAborted()
  if (!bytes || !isCurrent()) return
  guideExports.set(state, bytes)
  return {
    bytes,
    owners: instructionPartOwners(
      entry,
      new Map(Object.entries(assembly.members))
    ),
  }
}

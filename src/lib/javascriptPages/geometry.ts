import fsZds from '@src/lib/fs-zds'
import { readKclFileExtensions } from '@src/lib/kcl/execution/nativeInputs'
import { readImportGraph } from '@src/lib/javascriptPages/importGraph'
import { loadAssemblyPreview } from '@src/lib/javascriptPages/preview'
import { openKclGeometryExecution } from '@src/lib/kcl/scene/open'
import { isErr } from '@src/lib/trap'
import { toWebSafePath } from '@src/lib/paths'
import type { ProjectSourcesService } from '@src/lib/projectSession/next/contract'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import type { SceneExecutionSettings } from '@src/lib/kcl/scene/executionSettings'
import type { SettingsRegistryService } from '@src/registry/contracts/settings'

export interface SceneExecutionInput {
  src: string
  contents: string
  signal: AbortSignal
  capture: ProjectSourcesService['capture']
  projectRoot?: string
  wasm: Promise<ModuleType> | undefined
  settings: SettingsRegistryService
  native: SceneExecutionSettings
  token?: string
}

export async function loadPageGeometry(
  {
    src,
    contents,
    signal,
    capture,
    wasm,
    native,
    settings,
    token,
  }: SceneExecutionInput,
  entry: string
) {
  const request = {
    document: { src, contents },
    unnamedPath: 'page.js',
    signal,
  }
  const module = await wasm
  if (!module) return new Error('KCL runtime is unavailable.')
  const extensions = await readKclFileExtensions(Promise.resolve(module))
  const snapshot = await capture({
    ...request,
    include: (path) =>
      extensions.some((ext) => path.toLowerCase().endsWith(ext)),
  })
  if (isErr(snapshot)) return snapshot
  if (!snapshot.files.has(entry))
    return new Error('The page needs the matching KCL source: ' + entry)
  const graph = await readImportGraph(
    { ...snapshot, src: entry },
    module,
    signal
  )
  if (graph.buffers.size) {
    const buffers = await capture({
      ...request,
      include: (path) => graph.buffers.has(path),
    })
    if (isErr(buffers)) return buffers
    graph.snapshot = {
      ...graph.snapshot,
      files: new Map([...graph.snapshot.files, ...buffers.files]),
    }
  }
  const result = await loadAssemblyPreview(
    graph,
    module,
    native.configuration.peek(),
    (kclVersion, signal, onDisconnect) =>
      openKclGeometryExecution({
        wasm: Promise.resolve(module),
        settings,
        nativeSettings: native,
        token,
        kclVersion,
        signal,
        onDisconnect,
        size: { width: 256, height: 256 },
      }),
    signal
  )
  if (isErr(result)) return result
  return {
    owners: partOwners(entry, result.members),
    bytes: result.bytes,
  }
}

export function partOwners(
  entry: string,
  members: ReadonlyMap<string, string[]>
) {
  const owners = new Map<string, string>()
  // A leaf module is a more specific owner than a subassembly exporting the same bodies.
  const locations = [...members].sort(
    (a, b) => a[1].length - b[1].length || a[0].localeCompare(b[0])
  )
  for (const [source, ids] of locations)
    for (const id of ids)
      if (!owners.has(id))
        owners.set(
          id,
          toWebSafePath(fsZds.relative(fsZds.dirname(entry), source))
        )
  return owners
}

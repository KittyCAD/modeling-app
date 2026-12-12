import fsZds from '@src/lib/fs-zds'
import { readKclFileExtensions } from '@src/lib/kcl/execution/nativeInputs'
import { readImportGraph } from '@src/lib/assemblyInstructions/importGraph'
import { loadAssemblyPreview } from '@src/lib/assemblyInstructions/preview'
import { openKclGeometryExecution } from '@src/lib/kcl/scene/open'
import { isErr } from '@src/lib/trap'
import { toWebSafePath } from '@src/lib/paths'
import { guideFilename, parseGuide } from '@src/lib/assemblyInstructions/guide'
import type { Guide } from '@src/lib/assemblyInstructions/guide'
import type { ProjectSourcesService } from '@src/lib/projectSession/next/contract'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import type { SceneExecutionSettings } from '@src/lib/kcl/scene/executionSettings'
import type { SettingsRegistryService } from '@src/registry/contracts/settings'

export type InstructionsResult = {
  guide: Guide
  bytes: Uint8Array
  owners: Map<string, string>
  folder: string
  file: string
  indexFile: string
  initialStep?: string
  authorFile?: string
}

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

export async function executeInstructions(
  input: SceneExecutionInput
): Promise<InstructionsResult | Error> {
  const { src, contents, signal, capture, projectRoot } = input
  const file = fsZds.join(src)
  const fromKcl = /\.kcl$/i.test(file)
  const stem = fsZds.basename(file).replace(/\.kcl$/i, '')
  const folder = fromKcl
    ? fsZds.join(fsZds.dirname(file), 'instructions', stem)
    : fsZds.dirname(file)
  const parent = fsZds.dirname(fsZds.dirname(folder))
  const request = {
    document: { src: file, contents },
    unnamedPath: guideFilename,
    signal,
  }
  const guideSource = (path: string) =>
    fsZds.dirname(path) === folder && /\.json$/i.test(path)
  const captured = await capture({
    ...request,
    include: guideSource,
  })
  if (isErr(captured)) return captured
  const files = new Map<string, string>()
  for (const [path, bytes] of captured.files)
    if (guideSource(path))
      files.set(fsZds.basename(path), new TextDecoder().decode(bytes))
  const guide =
    fromKcl && !files.has(guideFilename)
      ? {
          title: 'Assembly instructions',
          assembly: toWebSafePath(fsZds.relative(folder, file)),
          introduction: '',
          steps: [],
        }
      : parseGuide(files)
  if (isErr(guide)) return guide
  const name = fsZds.basename(file)
  if (
    !fromKcl &&
    name !== guideFilename &&
    !guide.steps.some((step) => step.file === name)
  ) {
    return new Error(name + ' is not listed in guide.json.')
  }
  const entry = fsZds.join(folder, guide.assembly)
  if (fromKcl && entry !== file) {
    return new Error('guide.json must reference the open assembly: ' + name)
  }
  const base = {
    guide,
    file,
    authorFile: entry,
    indexFile: fsZds.join(folder, guideFilename),
    initialStep: fromKcl ? undefined : name,
    folder: toWebSafePath(fsZds.relative(projectRoot ?? parent, folder)),
  }
  const geometry = await loadInstructionGeometry(input, entry)
  return isErr(geometry) ? geometry : { ...base, ...geometry }
}

export async function loadInstructionGeometry(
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
    unnamedPath: guideFilename,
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
    return new Error(
      'Assembly instructions need the matching KCL source: ' + entry
    )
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
    owners: instructionPartOwners(entry, result.members),
    bytes: result.bytes,
  }
}

export function instructionPartOwners(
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

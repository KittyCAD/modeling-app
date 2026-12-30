import type { PreviewCache } from '@src/lib/kcl/previews/cache'
import fsZds from '@src/lib/fs-zds'
import type {
  AssemblyGraph,
  AssemblyModule,
} from '@src/lib/kcl/assemblyMap/importGraph'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'

export type PreviewContext = {
  graph: AssemblyGraph
  wasm: ModuleType
  configuration: object
  cache?: { assets: PreviewCache; execution: string; streamed: string }
}

export function previewSources(
  graph: AssemblyGraph,
  module: AssemblyModule,
  annotations?: string
) {
  const { path } = module
  const closure = new Set([path])
  const files = new Map<string, Uint8Array>()
  for (const name of closure) {
    const bytes = graph.snapshot.files.get(name)
    if (bytes) files.set(name, bytes)
    const imported = graph.modules.get(name)
    for (const child of imported?.imports ?? []) closure.add(child)
    for (const buffer of imported?.buffers ?? []) closure.add(buffer)
  }
  let src = path
  let code: string
  if (path.toLowerCase().endsWith('.kcl')) {
    code = new TextDecoder().decode(files.get(path))
  } else {
    code =
      '@settings(kclVersion = 3.0)\n' +
      (annotations ? annotations + '\n' : '') +
      'import ' +
      JSON.stringify(module.name) +
      ' as part'
    src = fsZds.join(fsZds.dirname(path), '__assembly_preview__.kcl')
    files.set(src, new TextEncoder().encode(code))
  }
  return { src, files, code }
}

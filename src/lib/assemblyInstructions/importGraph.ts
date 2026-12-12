import { traverse } from '@src/lang/queryAst'
import { parse, resultIsOk } from '@src/lang/wasm'
import fsZds from '@src/lib/fs-zds'
import type { KclSourceSnapshot } from '@src/lib/kcl/execution/sources'
import { isErr } from '@src/lib/trap'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'

export interface AssemblyModule {
  path: string
  name: string
  imports: string[]
  buffers?: string[]
  error?: string
}

export async function readImportGraph(
  snapshot: KclSourceSnapshot,
  wasm: ModuleType,
  signal: AbortSignal
) {
  const modules = new Map<string, AssemblyModule>()
  const root = fsZds.join(snapshot.src)
  const pending = new Set([root])
  const buffers = new Set<string>()
  const decoder = new TextDecoder()
  let lastYield = performance.now()
  for (const path of pending) {
    if (performance.now() - lastYield > 12) {
      await new Promise<void>((done) => setTimeout(done, 0))
      lastYield = performance.now()
    }
    signal.throwIfAborted()
    const module: AssemblyModule = {
      path,
      name: fsZds.basename(path),
      imports: [],
    }
    modules.set(path, module)
    const bytes = snapshot.files.get(path)
    if (!bytes) {
      module.error = 'Import missing from the project'
      continue
    }
    if (path.toLowerCase().endsWith('.gltf')) {
      try {
        const gltf = JSON.parse(decoder.decode(bytes))
        module.buffers = []
        for (const { uri } of gltf.buffers ?? []) {
          if (typeof uri !== 'string' || uri.startsWith('data:')) continue
          const buffer = fsZds.join(fsZds.dirname(path), uri)
          buffers.add(buffer)
          module.buffers.push(buffer)
        }
      } catch {
        module.error = 'Invalid glTF document'
      }
    }
    if (!path.toLowerCase().endsWith('.kcl')) continue
    const result = parse(decoder.decode(bytes), wasm)
    if (isErr(result) || !resultIsOk(result)) {
      module.error = isErr(result)
        ? result.message
        : (result.errors[0]?.message ?? 'Invalid KCL')
      continue
    }
    const imports = new Set<string>()
    traverse(result.program, {
      enter(node) {
        if (node.type !== 'ImportStatement' || node.path.type === 'Std') return
        const relative =
          node.path.type === 'Kcl' ? node.path.filename : node.path.path
        const child = fsZds.join(fsZds.dirname(path), relative)
        imports.add(child)
        pending.add(child)
      },
    })
    module.imports = [...imports]
  }
  return { root, modules, buffers, snapshot }
}

export type AssemblyGraph = Awaited<ReturnType<typeof readImportGraph>>

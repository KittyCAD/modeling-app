import { assertProjectPathWithoutSymlinks } from '@src/lib/fileSystem/projectPath'
import type { FileOperationsRegistryService } from '@src/registry/contracts/fileOperations'
import type { FileEntry } from '@src/lib/project'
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
  annotations?: Map<string, string>
  buffers?: string[]
  error?: string
}

export function assemblyFileReader(
  operations: Pick<FileOperationsRegistryService, 'stat'>,
  root: string,
  entries: readonly FileEntry[],
  signal: AbortSignal,
  read: (path: string) => Promise<Uint8Array>
) {
  const paths = new Set(entries.map((file) => fsZds.join(file.path)))
  return async (path: string, draft?: Uint8Array) => {
    signal.throwIfAborted()
    if (!paths.has(path))
      return Promise.reject(new Error('Import missing from the project'))
    await assertProjectPathWithoutSymlinks(operations, root, path)
    signal.throwIfAborted()
    return draft ?? read(path)
  }
}

export async function readImportGraph(
  snapshot: KclSourceSnapshot,
  wasm: ModuleType,
  signal: AbortSignal,
  read?: (path: string, draft?: Uint8Array) => Promise<Uint8Array>
) {
  const modules = new Map<string, AssemblyModule>()
  const root = fsZds.join(snapshot.src)
  const pending = new Set([root])
  const files = new Map<string, Uint8Array>()
  const load = async (path: string) => {
    signal.throwIfAborted()
    const draft = snapshot.files.get(path)
    const bytes =
      files.get(path) ??
      (read && path !== root ? await read(path, draft) : draft)
    signal.throwIfAborted()
    if (bytes) files.set(path, bytes)
    return bytes
  }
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
    const bytes = await load(path).catch((cause: unknown) => {
      signal.throwIfAborted()
      return isErr(cause) ? cause : new Error('Unable to read import')
    })
    if (isErr(bytes)) {
      module.error = bytes.message
      continue
    }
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
          if (!(await load(buffer))) module.error = 'Missing glTF buffer'
        }
      } catch {
        signal.throwIfAborted()
        module.error = 'Could not read the glTF document or its buffers'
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
        if (node.path.type === 'Foreign' && node.outerAttrs?.length) {
          const annotations = node.outerAttrs
            .map(({ start, end }) => decoder.decode(bytes.subarray(start, end)))
            .join('\n')
          module.annotations ??= new Map()
          module.annotations.set(child, annotations)
        }
        imports.add(child)
        pending.add(child)
      },
    })
    module.imports = [...imports]
  }
  const captured: KclSourceSnapshot = { src: snapshot.src, files }
  return { root, modules, buffers, snapshot: captured }
}

export type AssemblyGraph = Awaited<ReturnType<typeof readImportGraph>>

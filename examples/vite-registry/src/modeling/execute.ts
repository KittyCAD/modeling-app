import init, { Context, kcl_language_version, parse_wasm } from '@kittycad/kcl-wasm-lib'
import type { AuthService } from '../auth/contract.ts'
import { checkedPath } from '../file-system/contract.ts'
import type { FileResource } from '../file-system/contract.ts'
import { openGeometryEngine } from './engine.ts'

let initialized: ReturnType<typeof init> | undefined
const rootPath = '/workspace'
const assetLimit = 32 * 1024 * 1024

function projectFiles(file: FileResource, code: string, signal: AbortSignal) {
  const root = file.folder?.path ?? file.path.slice(0, -1)
  const entry = file.path.slice(root.length)
  function scoped(path: string) {
    const relative = path === rootPath || path === `${rootPath}/` ? ''
      : path.startsWith(`${rootPath}/`) ? path.slice(rootPath.length + 1) : path
    if (relative.startsWith('/')) throw new Error('Import must stay inside the opened folder.')
    const result: string[] = []
    for (const part of relative.split('/')) {
      if (part === '' || part === '.') continue
      if (part === '..') {
        if (!result.length) throw new Error('Import must stay inside the opened folder.')
        result.pop()
      } else result.push(part)
    }
    return checkedPath(result)
  }
  return {
    entrypoint: `${rootPath}/${entry.join('/')}`,
    async readFile(path: string) {
      signal.throwIfAborted()
      const parts = scoped(path)
      if (parts.join('/') === entry.join('/')) return new TextEncoder().encode(code)
      if (!file.folder) throw new Error('Open the containing folder to use local imports.')
      return file.fs.read([...root, ...parts], assetLimit, signal)
    },
    async exists(path: string) {
      signal.throwIfAborted()
      const parts = scoped(path)
      if (parts.join('/') === entry.join('/') || !parts.length) return true
      if (!file.folder) return false
      const name = parts.at(-1)
      try {
        return (await file.fs.list([...root, ...parts.slice(0, -1)], signal)).some((child) => child.name === name)
      } catch {
        signal.throwIfAborted()
        return false
      }
    },
    async getAllFiles(path: string) {
      signal.throwIfAborted()
      if (!file.folder) return entry
      return (await file.fs.list([...root, ...scoped(path)], signal)).map(({ name }) => name)
    },
  }
}

export function modelingError(error: unknown): string {
  if (error instanceof Error) return error.message
  if (typeof error === 'string') {
    try { return modelingError(JSON.parse(error)) } catch { return error }
  }
  if (error && typeof error === 'object') {
    if ('error' in error) return modelingError(error.error)
    if ('details' in error) return modelingError(error.details)
    if ('message' in error && typeof error.message === 'string') return error.message
    if ('msg' in error && typeof error.msg === 'string') return error.msg
  }
  return 'KCL execution failed.'
}

export async function executeKcl(auth: AuthService, file: FileResource, code: string, canceled: AbortSignal) {
  initialized ??= init().catch((error) => { initialized = undefined; throw error })
  await initialized
  canceled.throwIfAborted()
  const [program, issues] = parse_wasm(code)
  const errors = Array.isArray(issues) ? issues.filter((issue) => issue.severity !== 'Warning') : []
  if (!program || errors.length) throw new Error(errors.map(modelingError).join('\n') || 'Could not parse this KCL file.')
  const signal = AbortSignal.any([canceled, AbortSignal.timeout(90_000)])
  const programJson = JSON.stringify(program)
  const version: unknown = kcl_language_version(programJson)
  const engine = openGeometryEngine(auth, typeof version === 'string' ? version : undefined, signal)
  let context: Context | undefined
  try {
    await engine.connected
    signal.throwIfAborted()
    const files = projectFiles(file, code, signal)
    context = new Context(engine, files)
    const settings = '{}'
    await context.execute(programJson, files.entrypoint, settings)
    signal.throwIfAborted()
    const exported: readonly { name: string; contents: Uint8Array }[] = await context.export(JSON.stringify({
      type: 'gltf', storage: 'binary', presentation: 'compact',
      tessellation: { mode: 'visual' }, extras: ['geometry_uuids'],
    }), settings)
    signal.throwIfAborted()
    const model = exported.find(({ name }) => name.toLowerCase().endsWith('.glb'))
    if (!model) throw new Error('The engine returned no surface model.')
    return Uint8Array.from(model.contents).buffer
  } catch (error) {
    if (signal.aborted && !canceled.aborted) throw new Error('The modeling engine timed out.')
    throw error
  } finally {
    engine.dispose()
    context?.free()
  }
}

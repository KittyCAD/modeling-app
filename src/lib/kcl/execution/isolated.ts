import type { CompilationIssue } from '@rust/kcl-lib/bindings/CompilationIssue'
import type { SceneGraphDelta } from '@rust/kcl-lib/bindings/FrontendApi'
import type { NativeEngine } from '@src/lib/kcl/execution/runtime'
import {
  createNativeContext,
  initialiseWasm,
  type ModuleType,
} from '@src/lib/wasmRuntime'

function diagnostic(error: unknown) {
  try {
    const parsed = typeof error === 'string' ? JSON.parse(error) : error
    const details = parsed?.error?.details ?? parsed?.details
    if (typeof details?.msg === 'string') return details.msg.slice(0, 1024)
  } catch {
    // Some native errors are plain text.
  }
  return error instanceof Error
    ? error.message.split('\n')[0].slice(0, 1024)
    : 'KCL execution failed.'
}

/** A preview can only read the KCL files supplied for this execution. */
export async function executeIsolatedKcl(
  source: string,
  engine: NativeEngine,
  configuration: string,
  onReady: () => void,
  wasm?: ModuleType,
  options?: { entrypoint?: string; imports?: Record<string, string> }
) {
  const runtime = wasm ?? (await initialiseWasm())
  onReady()
  const path = options?.entrypoint ?? 'main.kcl'
  const files = new Map(Object.entries(options?.imports ?? {}))
  files.set(path, source)
  const key = (name: string) =>
    name.replaceAll('\\', '/').replace(/^([.]?\/)+/, '')
  const native = createNativeContext(runtime, engine, {
    async readFile(name: string) {
      const text = files.get(key(name))
      if (text === undefined)
        return Promise.reject(
          new Error('Import is missing from the supplied KCL sources')
        )
      return new TextEncoder().encode(text)
    },
    async exists(name: string) {
      return files.has(key(name))
    },
    async getAllFiles() {
      return JSON.stringify([...files.keys()])
    },
  })
  try {
    const [program, issues]: [unknown, CompilationIssue[]] =
      runtime.parse_wasm(source)
    if (!program || issues.some((i) => i.severity !== 'Warning'))
      return {
        status: 'error',
        diagnostics: issues.slice(0, 8).map((i) => i.message.slice(0, 1024)),
      }
    await native.open_project(
      0,
      JSON.stringify([{ id: 0, path, text: source }]),
      0
    )
    const delta: SceneGraphDelta = await native.execute(
      JSON.stringify(program),
      path,
      configuration
    )
    await engine.waitForAllModelingCommands()
    const diagnostics = delta.exec_outcome.issues
      .slice(0, 8)
      .map((i) => i.message.slice(0, 1024))
    if (delta.exec_outcome.issues.some((i) => i.severity !== 'Warning'))
      return { status: 'error', diagnostics }
    return { status: 'success', diagnostics }
  } catch (error) {
    return { status: 'error', diagnostics: [diagnostic(error)] }
  } finally {
    native.free()
  }
}

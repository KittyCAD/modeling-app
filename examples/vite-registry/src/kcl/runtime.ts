import init, { parse_wasm, recast_wasm } from '@kittycad/kcl-wasm-lib'
import type { CompilationIssue } from './diagnostics.ts'

let initialized: ReturnType<typeof init> | undefined

export function loadKcl() {
  initialized ??= init().catch((error) => { initialized = undefined; throw error })
  return initialized
}

export async function parseKcl(code: string, signal?: AbortSignal) {
  await loadKcl()
  signal?.throwIfAborted()
  const [program, issues] = parse_wasm(code)
  return { program, issues: (issues ?? []) as CompilationIssue[] }
}


export async function formatKcl(code: string, signal: AbortSignal): Promise<string> {
  const { program, issues } = await parseKcl(code, signal)
  if (!program || issues.some((issue) => issue.severity !== 'Warning')) {
    throw new Error('Fix KCL syntax errors before formatting.')
  }
  return recast_wasm(JSON.stringify(program))
}

import init, { parse_wasm } from '@kittycad/kcl-wasm-lib'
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

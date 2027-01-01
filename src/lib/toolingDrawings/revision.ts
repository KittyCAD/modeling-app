import { buildAssembly, type Assembly } from '@src/lib/toolingDrawings/assembly'
import {
  evaluateSheet,
  type Drawing,
  type Sources,
} from '@src/lib/toolingDrawings/document'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'

export interface Revision {
  sources: Sources
  drawing: Drawing
  assemblies: Assembly[]
}

// Only geometry can be reused. Every run resolves GD&T from the new execution.
export async function buildRevision(
  sources: Sources,
  wasm: Promise<ModuleType>,
  settings: object,
  signal: AbortSignal,
  previous?: Revision
): Promise<Revision | Error> {
  const drawing = await evaluateSheet(sources, wasm, settings, signal)
  if (drawing instanceof Error) return drawing
  const assemblies: Assembly[] = []
  for (const [index, pair] of drawing.pairs.entries()) {
    const prior = previous?.drawing.pairs[index]
    const built =
      previous &&
      JSON.stringify(prior?.profiles) === JSON.stringify(pair.profiles)
        ? previous.assemblies[index]
        : await buildAssembly(pair.profiles)
    signal.throwIfAborted()
    if (built instanceof Error) return built
    assemblies.push(built)
  }
  return { drawing, assemblies, sources }
}

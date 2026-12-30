import type { ModelingResults } from '@src/lib/kcl/execution/results'
import type { Signal } from '@preact/signals-core'

/** Engine fixtures execute ASTs without the editor executor. Only those fixtures
 * have a writable program, even when a helper receives a read-only view. */
export const testPrograms = new WeakMap<
  object,
  { ast: Signal<ModelingResults['ast']>; executedSource: Signal<string> }
>()

import { computed, effect, untracked } from '@preact/signals-core'
import type { Editor, EditorAreaHost } from '@src/lib/editors/registry/contract'
import { acquireAutomaticExecution } from '@src/lib/executors/automatic'
import { executionContext } from '@src/lib/executors/context'
import type {
  ExecutorCapability,
  ExecutorsService,
} from '@src/lib/executors/registry/contract'
import type { createKclExecution } from '@src/lib/kcl/execution/executor'
import { isErr } from '@src/lib/trap'

export interface KclReaderPolicy {
  source: ReturnType<typeof createKclExecution>['capability']
  getExecutors: () => ExecutorsService
  automatic: () => boolean
  attachRender: (editor: Editor, render: () => Promise<void>) => () => void
}

/** Data Areas share automatic demand and follow explicit Render code captures.
 * Merely invalidating an input in manual mode leaves the displayed data alone. */
export function bindKclReader<C extends ExecutorCapability>(
  reader: C,
  { source, getExecutors, automatic, attachRender }: KclReaderPolicy,
  dependencies: readonly ExecutorCapability[] = []
) {
  const bind = executionContext(reader, getExecutors)
  return (host: EditorAreaHost) => {
    const binding = bind(host)
    if (isErr(binding)) return binding
    const { executor, result } = binding
    const { editor, onDispose } = host
    // An untitled editor gets eligibility from its open Areas.
    for (const dependency of [source, ...dependencies]) {
      const lease = getExecutors().acquireExecutor(editor, dependency)
      if (isErr(lease)) return lease
      onDispose(lease.release)
    }
    const capture = executor.result(source)
    onDispose(attachRender(editor, () => executor.run(source)))
    onDispose(
      acquireAutomaticExecution(executor, reader, () => {
        if (automatic()) return true
        const initial = !result.value.completed
        return initial && (!capture.value.completed || !capture.value.stale)
      })
    )
    // Render code may originate in any sibling view. Only react to a new
    // capture, never to edits, failures or the reader's own completion.
    const completion = computed(() => capture.value.completed)
    let previous = completion.peek()
    onDispose(
      effect(() => {
        const next = completion.value
        if (previous === next) return
        previous = next
        const upstream = capture.peek()
        const current = result.peek()
        if (
          upstream.data &&
          !upstream.stale &&
          !current.running &&
          (current.stale || current.error)
        ) {
          untracked(() => void executor.run(reader))
        }
      })
    )
    return {
      result: computed(() => {
        const state = result.value
        const upstream = capture.value
        return { ...state, error: upstream.error ?? state.error }
      }),
      retry: () => executor.run(reader),
    }
  }
}

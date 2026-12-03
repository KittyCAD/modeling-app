import {
  computed,
  effect,
  signal,
  type ReadonlySignal,
} from '@preact/signals-core'
import type { Editor } from '@src/lib/editors/registry/contract'
import type { KclViewExecutionState } from '@src/lib/kcl/modeling/viewExecution'

/** Keep the latest run with the document so changing editor views preserves its messages. */
export function createExecutionLogs() {
  const documents = new WeakMap<Editor, ReturnType<typeof createDocumentLog>>()
  function documentLog(editor: Editor) {
    const existing = documents.get(editor)
    if (existing) return existing
    const log = createDocumentLog()
    documents.set(editor, log)
    return log
  }

  return {
    messages: (editor: Editor): ReadonlySignal<string[]> =>
      documentLog(editor).messages,
    track: (
      editor: Editor,
      execution: ReadonlySignal<KclViewExecutionState>
    ) => {
      const log = documentLog(editor)
      const owner = Symbol()
      const progress = computed(() => {
        const state = execution.value
        return state.running ? 'running' : (state.error ?? state.result)
      })
      return effect(() => {
        const update = progress.value
        if (update === 'running') {
          log.owner = owner
          log.messages.value = []
        } else if (update && log.owner === owner) {
          log.messages.value = update instanceof Error ? [update.message] : []
        }
      })
    },
  }
}

function createDocumentLog() {
  return {
    owner: undefined as symbol | undefined,
    messages: signal<string[]>([]),
  }
}

import {
  computed,
  effect,
  signal,
  type ReadonlySignal,
} from '@preact/signals-core'
import type { Editor } from '@src/lib/editors/registry/contract'
import type { KclRuntime } from '@src/lib/kcl/execution/runtime'

type ExecutionLogSource = Pick<KclRuntime, 'executing' | 'logs'>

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
      source: ReadonlySignal<ExecutionLogSource | undefined>
    ) => {
      const log = documentLog(editor)
      const owner = Symbol()
      const progress = computed(() => {
        const runtime = source.value
        return runtime?.executing.value ? 'running' : runtime?.logs.value
      })
      return effect(() => {
        const update = progress.value
        if (update === 'running') {
          log.owner = owner
          log.messages.value = []
        } else if (update && log.owner === owner) {
          log.messages.value = update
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

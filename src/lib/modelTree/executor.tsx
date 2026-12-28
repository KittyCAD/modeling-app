import { effect, untracked } from '@preact/signals-core'
import { useSignals } from '@preact/signals-react/runtime'
import { defineEditorArea } from '@src/lib/editors/areas'
import { createEditorCleanup } from '@src/lib/editors/lifecycle'
import type { Editor } from '@src/lib/editors/registry/contract'
import {
  defineExecutorCapability,
  type ExecutorRunContext,
} from '@src/lib/executors/registry/contract'
import { KclConnectionStatus } from '@src/lib/kcl/modeling/KclConnectionStatus'
import type { KclViewExecutionState } from '@src/lib/kcl/modeling/viewExecution'
import type { AcquireEditorGeometry } from '@src/lib/kcl/registry/contract'
import { readKclModel } from '@src/lib/modelTree/kcl'
import { ModelTreeSurface } from '@src/lib/modelTree/ModelTreeSurface'
import { exportSolidGeometry } from '@src/lib/modelTree/solidGeometry'
import { isErr } from '@src/lib/trap'

type View = Exclude<ReturnType<AcquireEditorGeometry>, Error>

// An explicit executor request can also come from outside a mounted Area.
async function evaluation(view: View, signal: AbortSignal) {
  const ready = Promise.withResolvers<KclViewExecutionState>()
  const cancel = () => ready.reject(signal.reason)
  signal.throwIfAborted()
  signal.addEventListener('abort', cancel, { once: true })
  const stop = effect(() => {
    const state = view.execution.value
    if (!state.running && (state.error || state.result)) {
      ready.resolve(state)
    }
  })
  try {
    return await ready.promise
  } finally {
    signal.removeEventListener('abort', cancel)
    stop()
  }
}

export function createIfcExecutor(acquire: AcquireEditorGeometry | undefined) {
  const documents = new WeakMap<
    Editor,
    { view: View; copies: number; dispose: () => void }
  >()
  const unavailable = () => new Error('KCL execution is unavailable.')
  const capability = defineExecutorCapability({
    id: 'kcl.model-tree',
    matches: ({ languageId }) => languageId === 'kcl',
    revision: (executor) =>
      documents.get(executor.editor)?.view.execution.value.result,
    async execute(
      contents: string,
      { editor, signal, src }: ExecutorRunContext
    ) {
      if (!acquire) {
        return unavailable()
      }
      const temporary = createEditorCleanup()
      try {
        const view =
          documents.get(editor)?.view ??
          acquire(editor, temporary.onDispose, 'live')
        if (isErr(view)) {
          return view
        }
        const previous = view.execution.peek()
        if (previous.stale && !previous.running) {
          await view.render()
        }
        const state = await evaluation(view, signal)
        signal.throwIfAborted()
        if (state.error) {
          return state.error
        }
        const model = state.result
        if (
          !model ||
          state.stale ||
          editor.contents.peek() !== contents ||
          (editor.src.peek() ?? '') !== src
        ) {
          return new Error('KCL changed while reading the model tree.')
        }
        return {
          model,
          sources: state.successfulSources,
          items: readKclModel(model.variables),
        }
      } finally {
        temporary.dispose()
      }
    },
  })
  const area = defineEditorArea(({ editor, onDispose }) => {
    if (!acquire) {
      return unavailable()
    }
    let doc = documents.get(editor)
    if (!doc) {
      const cleanup = createEditorCleanup()
      const view = acquire(editor, cleanup.onDispose, 'live')
      if (isErr(view)) {
        cleanup.dispose()
        return view
      }
      doc = { view, copies: 0, dispose: cleanup.dispose }
      documents.set(editor, doc)
      let last: KclViewExecutionState['result']
      cleanup.onDispose(
        effect(() => {
          const state = view.execution.value
          if (
            state.running ||
            state.stale ||
            state.error ||
            !state.result ||
            state.result === last
          ) {
            return
          }
          last = state.result
          untracked(() => void view.executor.run(capability))
        })
      )
    }
    const owner = doc
    owner.copies++
    onDispose(() => {
      if (--owner.copies === 0) {
        documents.delete(editor)
        owner.dispose()
      }
    })
    return owner.view
  })({
    id: capability.id,
    label: 'Model Tree',
    icon: 'fileExplorer',
    priority: -100,
    enabled: () => !!acquire,
    matches: capability.matches,
    Component: function TreeWorkspace({ context, editor }) {
      useSignals()
      const { executor, session, execution, runtimeFor } = context
      const result = executor.result(capability).value
      const state = execution.value
      const data = result.data
      const runtime = data && runtimeFor(data.model)
      const current = () => {
        const live = executor.result(capability).value
        const view = execution.value
        return (
          !!data &&
          live.data === data &&
          !live.running &&
          !live.stale &&
          !live.error &&
          !view.running &&
          !view.stale &&
          !view.error &&
          view.result === data.model &&
          !!runtime &&
          runtimeFor(data.model) === runtime
        )
      }
      const error = state.error ?? result.error
      const connection = session.state.value.type
      const reconnect =
        connection === 'error' ||
        connection === 'idle' ||
        (connection === 'connecting' && !error)
      return (
        <ModelTreeSurface
          source={result.input?.contents ?? ''}
          program={runtime?.ast.peek() ?? undefined}
          items={data?.items}
          executionError={error}
          connection={
            reconnect ? <KclConnectionStatus session={session} /> : undefined
          }
          stale={!current()}
          readOnly={editor.readOnly.value}
          save={(changes) => {
            if (!current() || editor.readOnly.peek()) {
              return new Error('Wait for the current KCL before editing.')
            }
            editor.dispatch({ changes })
          }}
          exportGeometry={(items, signal) => {
            if (!runtime || !current()) {
              return Promise.reject(
                new Error('Wait for the current model before exporting.')
              )
            }
            return exportSolidGeometry(
              runtime.exportModel,
              items.flatMap((item) => (item.body ? [item.body] : [])),
              () => !signal.aborted && current()
            )
          }}
        />
      )
    },
  })
  return { capability, area }
}

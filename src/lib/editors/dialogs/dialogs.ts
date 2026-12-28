import { computed, signal, type ReadonlySignal } from '@preact/signals-core'
import { createEditorDocument } from '@src/lib/editors/document'
import type { Editor } from '@src/lib/editors/registry/contract'
import type {
  CollectDialog,
  EditorDialogView,
} from '@src/lib/editors/dialogs/registry/contract'

interface ActiveDialog {
  id: number
  title: string
  draft: Editor
  views: ReadonlySignal<readonly EditorDialogView[]>
  error: ReadonlySignal<string | undefined>
  checking: ReadonlySignal<boolean>
  cancel: () => void
  submit: () => Promise<void>
}

/** Each Area owns one pending invocation. Its draft never joins project saving or execution. */
export function createEditorDialogs(
  views?: ReadonlySignal<readonly EditorDialogView[]>
) {
  let nextId = 0
  let disposed = false
  function dispose() {
    disposed = true
    cancel()
  }
  const active = signal<ActiveDialog>()
  const cancel = () => active.peek()?.cancel()
  const forInvocation =
    (lifetime: AbortSignal): CollectDialog =>
    (request) =>
      new Promise((resolve) => {
        const cancelled = new Error('Dialog cancelled.')
        if (disposed || lifetime.aborted) return resolve(cancelled)
        cancel()
        const backing = createEditorDocument(request.contents)
        const draft: Editor = {
          ...backing.document,
          get state() {
            return backing.document.state
          },
          id: Symbol(request.documentType),
          src: signal(undefined),
          classification: signal(undefined),
          readOnly: signal(false),
        }
        const error = signal<string>()
        const checking = signal(false)
        let pending: AbortController | undefined
        function invalidate() {
          pending?.abort()
          pending = undefined
          checking.value = false
          error.value = undefined
        }
        draft.subscribe((update) => {
          if (update.docChanged) invalidate()
        })
        function close() {
          if (draft.signal.aborted) return
          lifetime.removeEventListener('abort', dismiss)
          invalidate()
          backing.dispose()
          if (active.peek()?.draft === draft) active.value = undefined
        }
        function dismiss() {
          close()
          resolve(cancelled)
        }
        lifetime.addEventListener('abort', dismiss, { once: true })
        active.value = {
          id: ++nextId,
          title: request.title,
          draft,
          error,
          checking,
          views: computed(() =>
            (views?.value ?? []).filter(
              (view) => view.documentType === request.documentType
            )
          ),
          cancel: dismiss,
          async submit() {
            if (checking.peek() || draft.signal.aborted) return
            const attempt = new AbortController()
            pending = attempt
            checking.value = true
            try {
              const result = await request.parse(
                draft.contents.peek(),
                attempt.signal
              )
              if (attempt.signal.aborted) return
              if (result instanceof Error) error.value = result.message
              else {
                close()
                resolve(result)
              }
            } catch (cause) {
              if (!attempt.signal.aborted)
                error.value =
                  cause instanceof Error
                    ? cause.message
                    : 'Unable to check arguments.'
            } finally {
              if (pending === attempt) {
                pending = undefined
                checking.value = false
              }
            }
          },
        }
      })
  return {
    active: computed(() => active.value),
    cancel,
    dispose,
    forInvocation,
  }
}
export type EditorDialogs = ReturnType<typeof createEditorDialogs>

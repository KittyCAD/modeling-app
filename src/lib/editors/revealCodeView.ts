import type { EditorView } from '@codemirror/view'
import { effect } from '@preact/signals-core'
import type { Editor, EditorsService } from '@src/lib/editors/registry/contract'
import { isErr } from '@src/lib/trap'

export async function revealCodeView(
  editors: EditorsService,
  editor: Editor,
  request: AbortSignal
) {
  const signal = AbortSignal.any([request, editor.signal])
  if (signal.aborted) return
  const docked = editors.docked?.peek() ?? false
  const instance =
    editors.views
      .peek()
      .find(
        (view) =>
          view.editor === editor &&
          (docked ||
            editors.viewState(view).peek().selected?.id === 'editors.code')
      ) ?? editors.createView(editor, 'editors.code')
  if (isErr(instance)) return instance
  if (signal.aborted) return
  if (docked) {
    editors.bindMode?.(instance, 'editors.code')
    editors.revealView(instance.id, 'editors.code')
  } else editors.revealView(instance.id)

  // Creating or revealing a Code tab schedules its mount in the editor pane.
  const ready = Promise.withResolvers<EditorView | undefined>()
  const cancel = () => ready.resolve(undefined)
  if (signal.aborted) return
  signal.addEventListener('abort', cancel, { once: true })
  const stop = effect(() => {
    const view = instance.codeView.value
    if (view) ready.resolve(view)
    else if (
      !editors.views.value.includes(instance) ||
      (docked
        ? !editors.docked?.value
        : editors.viewState(instance).value.selected?.id !== 'editors.code')
    )
      cancel()
  })
  try {
    return await ready.promise
  } finally {
    stop()
    signal.removeEventListener('abort', cancel)
  }
}

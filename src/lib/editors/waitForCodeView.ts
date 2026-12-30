import { effect } from '@preact/signals-core'
import type { EditorView } from '@codemirror/view'
import type {
  EditorsService,
  EditorAreaGroup,
} from '@src/lib/editors/registry/contract'
// A reveal can precede the Code surface mounting in its Area.
export async function waitForCodeView(
  editors: EditorsService,
  instance: EditorAreaGroup,
  signal: AbortSignal,
  isTarget: () => boolean
) {
  const ready = Promise.withResolvers<EditorView | undefined>()
  const cancel = () => ready.resolve(undefined)
  if (signal.aborted) return
  signal.addEventListener('abort', cancel, { once: true })
  function resolveMountedView() {
    if (
      signal.aborted ||
      !editors.areaGroups.value.includes(instance) ||
      !isTarget()
    ) {
      cancel()
      return
    }
    const view = editors.areaTarget(instance.id, 'editors.code')?.codeView.value
    if (view?.dom.isConnected) ready.resolve(view)
    else if (view) {
      // A retained CodeMirror can move back into an Area slot without changing signals.
      observer.observe(view.dom.ownerDocument, {
        childList: true,
        subtree: true,
      })
    }
  }
  const observer = new MutationObserver(resolveMountedView)
  const stop = effect(resolveMountedView)
  try {
    return await ready.promise
  } finally {
    stop()
    observer.disconnect()
    signal.removeEventListener('abort', cancel)
  }
}

import { reportRejection } from '@src/lib/trap'
import type { HistoryDirection } from '@src/lib/editors/document'
import type { EditorView } from '@codemirror/view'
import type { Editor } from '@src/lib/editors/registry/contract'
import type { ReadonlySignal } from '@preact/signals-core'
import { areaGroupForTarget } from '@src/lib/editors/focus'
import type { EditorAreaGroup } from '@src/lib/editors/registry/contract'

export type HistoryCommand = (
  direction: HistoryDirection,
  documentOnly?: boolean
) => Promise<boolean>

/** All Areas edit one document history; text controls retain their own native editing history. */
export function createEditorHistory(
  views: ReadonlySignal<readonly EditorAreaGroup[]>,
  commandFor: (editor?: Editor) => HistoryCommand | undefined
) {
  const isLocalText = (
    instance: EditorAreaGroup | undefined,
    target: EventTarget | null
  ) => {
    if (!(target instanceof Element)) return false
    if (instance?.codeView.peek()?.dom.contains(target)) return false
    return (
      target instanceof HTMLTextAreaElement ||
      (target instanceof HTMLInputElement &&
        ![
          'button',
          'checkbox',
          'radio',
          'range',
          'color',
          'submit',
          'reset',
          'file',
        ].includes(target.type)) ||
      target.closest('[contenteditable="true"]') !== null
    )
  }
  const direction = (event: KeyboardEvent) => {
    if (!(event.metaKey || event.ctrlKey) || event.altKey) return
    const key = event.key.toLowerCase()
    if (key === 'z') return event.shiftKey ? 'redo' : 'undo'
    if (key === 'y' && !event.shiftKey) return 'redo'
  }
  const targetForKey = (event: KeyboardEvent) => {
    const target = event.composedPath()[0] ?? event.target
    const instance = areaGroupForTarget(views.peek(), target)
    return instance && !isLocalText(instance, target) ? instance : undefined
  }
  const run = (
    editor: Editor,
    action: HistoryDirection,
    view?: EditorView,
    eventTarget?: EventTarget | null
  ) => {
    const before = editor.state
    const reveal = (changed: boolean) => {
      if (
        changed &&
        view &&
        view.dom.isConnected &&
        editor.state !== before &&
        view.state.doc.eq(editor.state.doc)
      )
        view.dispatch({
          selection: editor.state.selection,
          scrollIntoView: true,
        })
    }
    const target =
      eventTarget instanceof Element
        ? eventTarget
        : (view?.dom ?? document.activeElement)
    const documentOnly = !!target?.closest('[data-document-history]')
    const command = commandFor(editor)
    if (command) {
      void command(action, documentOnly).then(reveal).catch(reportRejection)
      return true
    }
    const changed = editor[action]()
    reveal(changed)
    return changed
  }
  const apply = (
    instance: EditorAreaGroup,
    action: HistoryDirection,
    target: EventTarget | null
  ) => {
    const code = instance.codeView.peek()
    run(
      instance.editor,
      action,
      target instanceof Node && code?.dom.contains(target) ? code : undefined,
      target
    )
  }
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.defaultPrevented) return
    const action = direction(event)
    const instance = action && targetForKey(event)
    if (!action || !instance) return
    event.preventDefault()
    event.stopPropagation()
    apply(instance, action, event.target)
  }
  window.addEventListener('keydown', onKeyDown)
  const removeMenu = window.electron?.menuOn((data) => {
    if (data.menuLabel !== 'Edit.Undo' && data.menuLabel !== 'Edit.Redo') return
    const target = document.activeElement
    const instance = areaGroupForTarget(views.peek(), target)
    const action = data.menuLabel === 'Edit.Undo' ? 'undo' : 'redo'
    if (instance && !isLocalText(instance, target))
      apply(instance, action, target)
    else if (isLocalText(instance, target)) document.execCommand(action)
    else void commandFor()?.(action).catch(reportRejection)
  })
  return {
    run,
    ownsKeyEvent: (event: KeyboardEvent) =>
      direction(event) !== undefined && targetForKey(event) !== undefined,
    dispose: () => {
      window.removeEventListener('keydown', onKeyDown)
      removeMenu?.()
    },
  }
}

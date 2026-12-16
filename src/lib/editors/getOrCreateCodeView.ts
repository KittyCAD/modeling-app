import type { Editor, EditorsService } from '@src/lib/editors/registry/contract'

export function getOrCreateCodeView(editors: EditorsService, editor: Editor) {
  return (
    editors.views
      .peek()
      .find(
        (view) =>
          view.editor === editor &&
          editors.viewState(view).peek().selected?.id === 'editors.code' &&
          view.codeView.peek()
      ) ?? editors.createView(editor, 'editors.code')
  )
}

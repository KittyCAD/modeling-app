import { expect, it } from 'vitest'
import { createEditorDocument } from '@src/lib/editors/document'
import { filePreview } from '@src/lib/projectSession/next/pendingFileOpen'

it('reveals the imported code when a toolbar command changes the document behind a binary preview', () => {
  const opening = new AbortController()
  const preview = filePreview(opening.signal)
  const editor = createEditorDocument('')
  const other = createEditorDocument('')
  try {
    const file = {
      owner: Symbol(),
      hiddenDocument: editor.document,
      message: 'Binary file',
    }
    preview.value = file
    editor.document.dispatch({ selection: { anchor: 0 } })
    other.document.dispatch({ changes: { from: 0, insert: 'other = 1' } })
    expect(preview.peek()).toBe(file)
    editor.document.dispatch({
      changes: { from: 0, insert: 'import "cube.step" as cube' },
    })
    expect(preview.peek()).toBeUndefined()
    editor.document.undo()
    expect(preview.peek()).toBeUndefined()
  } finally {
    opening.abort()
    editor.dispose()
    other.dispose()
  }
})

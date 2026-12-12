import type { Editor, EditorFormatter } from './contract.ts'

export async function formatEditor(editor: Editor, formatter: EditorFormatter) {
  const before = editor.contents.peek()
  const after = await formatter.format(before, editor.signal)
  editor.signal.throwIfAborted()
  if (editor.contents.peek() !== before || before === after) return

  let from = 0
  while (from < before.length && from < after.length && before[from] === after[from]) from += 1
  let end = 0
  while (end < before.length - from && end < after.length - from
    && before[before.length - end - 1] === after[after.length - end - 1]) end += 1
  editor.dispatch({
    changes: { from, to: before.length - end, insert: after.slice(from, after.length - end) },
    userEvent: 'input.format',
  })
}

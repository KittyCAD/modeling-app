import type { Diagnostic } from '@codemirror/lint'
import type { Text } from '@codemirror/state'
import { markdownMessageElement } from '@src/lib/markdown'
import { isArray, isRecord } from '@src/lib/utils'

/** KCL attaches a suggested replacement and its UTF-16 range to lint messages. */
export function kclDiagnostic(
  item: Diagnostic,
  data: unknown,
  doc: Text
): Diagnostic {
  const result = {
    ...item,
    renderMessage: () => markdownMessageElement(item.message),
  }
  if (!isArray(data)) return result
  const [suggestion, range] = data
  if (
    !isRecord(suggestion) ||
    !isRecord(range) ||
    typeof suggestion.title !== 'string' ||
    typeof suggestion.insert !== 'string'
  )
    return result
  const { title, insert } = suggestion
  const offset = (position: unknown) => {
    if (
      !isRecord(position) ||
      typeof position.line !== 'number' ||
      typeof position.character !== 'number'
    )
      return
    if (
      !Number.isInteger(position.line) ||
      position.line < 0 ||
      position.line >= doc.lines
    )
      return
    const row = doc.line(position.line + 1)
    if (
      Number.isInteger(position.character) &&
      position.character >= 0 &&
      position.character <= row.length
    )
      return row.from + position.character
  }
  const from = offset(range.start)
  const to = offset(range.end)
  if (from === undefined || to === undefined || from > to) return result
  return {
    ...result,
    actions: [
      {
        name: title,
        apply(view) {
          if (view.state.doc.eq(doc))
            view.dispatch({ changes: { from, to, insert } })
        },
      },
    ],
  }
}

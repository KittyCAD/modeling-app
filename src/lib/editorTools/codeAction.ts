import type { ChangeSet, Text } from '@codemirror/state'
import type {
  CodeAction,
  TextEdit,
  VersionedTextDocumentIdentifier,
} from 'vscode-languageserver-protocol'

/** CodeMirror offsets and LSP characters both count UTF-16 code units.
 * Every edit addresses the original snapshot, even when earlier edits insert lines.
 */
export function rewriteAction(
  title: string,
  textDocument: VersionedTextDocumentIdentifier,
  doc: Text,
  changes: ChangeSet
) {
  function position(offset: number) {
    const line = doc.lineAt(offset)
    return { line: line.number - 1, character: offset - line.from }
  }
  const edits: TextEdit[] = []
  changes.iterChanges((from, to, _newFrom, _newTo, insert) => {
    edits.push({
      range: { start: position(from), end: position(to) },
      newText: insert.toString(),
    })
  })
  return {
    title,
    kind: 'refactor.rewrite',
    edit: { documentChanges: [{ textDocument, edits }] },
  } satisfies CodeAction
}

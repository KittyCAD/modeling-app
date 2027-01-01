import type { ChangeSet, Text } from '@codemirror/state'
import type {
  CodeAction,
  TextEdit,
  VersionedTextDocumentIdentifier,
} from 'vscode-languageserver-protocol'

/**
 * Describe a local preview as a versioned LSP code action. The Area keeps
 * the CodeMirror changes for applying the edit. No language server is involved.
 */
export function rewriteAction(
  title: string,
  textDocument: VersionedTextDocumentIdentifier,
  doc: Text,
  changes: ChangeSet
) {
  // CodeMirror numbers lines from 1 and LSP numbers them from 0.
  // Both count characters in UTF-16 code units.
  function position(offset: number) {
    const line = doc.lineAt(offset)
    return { line: line.number - 1, character: offset - line.from }
  }
  const edits: TextEdit[] = []
  // All ranges refer to the original text. Inserting a line in the first
  // edit must leave the line numbers of the remaining edits unchanged.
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

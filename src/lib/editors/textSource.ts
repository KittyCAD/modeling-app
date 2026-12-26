import { MAX_EDITOR_TEXT_FILE_BYTES } from '@src/lib/constants'
import type { Editor } from '@src/lib/editors/registry/contract'
import { decodeTextFile } from '@src/lib/textFiles'

/** Files that need a preview must never acquire an editable, lossy text buffer. */
export class FilePreviewRequired extends Error {
  constructor(
    message: string,
    readonly size?: number
  ) {
    super(message)
  }
}

const crlfEditors = new WeakSet<Editor>()

export function readEditorText(
  bytes: Uint8Array,
  approvedBytes = MAX_EDITOR_TEXT_FILE_BYTES
) {
  if (bytes.byteLength > approvedBytes) {
    return new FilePreviewRequired(
      'This file is too large to open automatically.',
      bytes.byteLength
    )
  }
  const text = decodeTextFile(bytes)
  if (text instanceof Error) return new FilePreviewRequired(text.message)
  return text
}

export function rememberLineEndings(editor: Editor, text: string) {
  if (text.match(/\r?\n/)?.[0] === '\r\n') crlfEditors.add(editor)
  else crlfEditors.delete(editor)
}

export function textForStorage(editor: Editor, contents: string) {
  return crlfEditors.has(editor) ? contents.replace(/\r?\n/g, '\r\n') : contents
}

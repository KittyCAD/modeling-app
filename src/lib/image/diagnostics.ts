import type { Editor } from '@src/lib/editors/registry/contract'
import type { BinaryProblem } from '@src/lib/editorProblems/registry/contract'
import { signal, type Signal } from '@preact/signals-core'

/** Each storage refresh replaces the bytes. A late decoder event can only affect its own revision. */
const failures = new WeakMap<Uint8Array, Signal<boolean>>()
export function imageDecodeFailed(bytes: Uint8Array) {
  let failure = failures.get(bytes)
  if (!failure) {
    failure = signal(false)
    failures.set(bytes, failure)
  }
  return failure
}

const signature = [137, 80, 78, 71, 13, 10, 26, 10]
const endChunk = [0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130]

function pngError(bytes: Uint8Array) {
  // Browser decoders sniff the format and may accept a different image type or a truncated PNG.
  if (!signature.every((value, i) => bytes[i] === value))
    return 'The file is missing the PNG signature.'
  if (
    !endChunk.every(
      (value, i) => bytes[bytes.length - endChunk.length + i] === value
    )
  )
    return 'The PNG is incomplete or its final chunk is invalid.'
}

export function imageDiagnostics(editor: Editor): BinaryProblem[] {
  const bytes = editor.binary?.value
  const path = editor.src.value
  const type = editor.classification.value?.mediaType
  if (!bytes || !path || !type?.startsWith('image/')) return []
  const message =
    (type === 'image/png' ? pngError(bytes) : undefined) ??
    (imageDecodeFailed(bytes).value
      ? 'The browser could not decode the image data.'
      : undefined)
  return message ? [{ path, message, severity: 'error' }] : []
}

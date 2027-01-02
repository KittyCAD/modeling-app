import { signal, type Signal } from '@preact/signals-core'

/** A file selection belongs to one draft and expires with it. Only the text
 * goes to Personal Resources. Sending a prompt never grants future file access. */
const selections = new WeakMap<Signal<string>, Signal<readonly File[]>>()
export function attachments(draft: Signal<string>) {
  let files = selections.get(draft)
  if (!files) {
    files = signal<readonly File[]>([])
    selections.set(draft, files)
  }
  return files
}

export async function encodeAttachments(files: readonly File[]) {
  return Promise.all(
    files.map(async (file) => ({
      name: file.name,
      mimetype: file.type || 'application/octet-stream',
      data: Array.from(new Uint8Array(await file.arrayBuffer())),
    }))
  )
}

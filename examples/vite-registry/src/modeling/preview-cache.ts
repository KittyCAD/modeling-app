import type { FileResource } from '../file-system/contract.ts'

export interface ModelPreview {
  readonly bytes: ArrayBuffer
  readonly source: string
}

export function createPreviewCache(byteLimit = 64 * 1024 * 1024, countLimit = 8) {
  let entries: { file: FileResource; preview: ModelPreview }[] = []
  let size = 0
  const sameFile = (left: FileResource, right: FileResource) => left.id === right.id && left.fs === right.fs

  return {
    get(file: FileResource) {
      const index = entries.findIndex((entry) => sameFile(entry.file, file))
      if (index < 0) return
      const [entry] = entries.splice(index, 1)
      entries.push(entry)
      return entry.preview
    },
    set(file: FileResource, preview: ModelPreview) {
      const previous = entries.findIndex((entry) => sameFile(entry.file, file))
      if (previous >= 0) size -= entries.splice(previous, 1)[0].preview.bytes.byteLength
      if (preview.bytes.byteLength > byteLimit || countLimit < 1) return
      while (size + preview.bytes.byteLength > byteLimit || entries.length >= countLimit) {
        size -= entries.shift()!.preview.bytes.byteLength
      }
      entries.push({ file, preview })
      size += preview.bytes.byteLength
    },
    clear() {
      entries = []
      size = 0
    },
  }
}

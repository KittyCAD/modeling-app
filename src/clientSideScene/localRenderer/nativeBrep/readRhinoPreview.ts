import { MAX_PREVIEW_BYTES } from '@src/clientSideScene/localRenderer/nativeBrep/protocol'
import { Decompress } from 'fzstd'

type RhinoReader = { readPreview(bytes: Uint8Array): string | Error }
let rhinoReader: Promise<RhinoReader> | undefined

export function decodeRhinoPreview(bytes: Uint8Array): Uint8Array {
  if (
    bytes.length >= 4 &&
    new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(
      0,
      true
    ) === 0xfd2fb528
  ) {
    const chunks: Uint8Array[] = []
    let length = 0
    const decoder = new Decompress((chunk) => {
      length += chunk.byteLength
      if (length > MAX_PREVIEW_BYTES) {
        // eslint-disable-next-line suggest-no-throw/suggest-no-throw -- Stop the streaming decoder before it expands more output.
        throw new Error('Snapshot exceeds preview size limit')
      }
      chunks.push(chunk)
    })
    decoder.push(bytes, true)
    bytes = new Uint8Array(length)
    let offset = 0
    for (const chunk of chunks) {
      bytes.set(chunk, offset)
      offset += chunk.byteLength
    }
  }

  return bytes
}

export async function readRhinoPreview(
  bytes: Uint8Array
): Promise<string | Error> {
  const decoded = decodeRhinoPreview(bytes)
  const readerUrl = new URL('/preview-rhino/reader.mjs', import.meta.url).href
  rhinoReader ??= import(/* @vite-ignore */ readerUrl).then(
    ({ default: initialize }) => initialize()
  )
  const reader = await rhinoReader
  return reader.readPreview(decoded)
}

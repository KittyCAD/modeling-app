import JSZip from 'jszip'
import { FileTooLarge } from '../file-system/contract.ts'

declare module 'jszip' {
  interface JSZipObject {
    internalStream(type: 'uint8array'): JSZip.JSZipStreamHelper<Uint8Array>
  }
}

async function readZipBody(response: Response, limit: number, signal: AbortSignal) {
  if (!response.body) throw new Error('Zoo returned an empty project download.')
  const reader = response.body.getReader()
  const chunks: Uint8Array<ArrayBuffer>[] = []
  let size = 0
  try {
    while (true) {
      signal.throwIfAborted()
      const next = await reader.read()
      if (next.done) break
      size += next.value.byteLength
      if (size > limit) throw new FileTooLarge()
      chunks.push(next.value)
    }
    signal.throwIfAborted()
  } catch (error) {
    void reader.cancel().catch(() => {})
    throw error
  } finally {
    reader.releaseLock()
  }
  return new Blob(chunks).arrayBuffer()
}

export async function readFileArchive(response: Response, path: string, limit: number, signal: AbortSignal) {
  // Allow the ZIP headers and directory overhead in addition to the file bytes.
  const zip = await JSZip.loadAsync(await readZipBody(response, limit + 64 * 1024, signal))
  signal.throwIfAborted()
  const entry = zip.file(path)
  if (!entry || entry.unsafeOriginalName !== path || Object.values(zip.files).some((file) => !file.dir && file !== entry)) {
    throw new Error('Zoo did not return the requested project file.')
  }
  return new Promise<Uint8Array>((resolve, reject) => {
    const stream = entry.internalStream('uint8array')
    const bytes = new Uint8Array(limit)
    let size = 0
    function stop(error: unknown) {
      stream.pause()
      signal.removeEventListener('abort', abort)
      reject(error)
    }
    function abort() { stop(signal.reason) }
    signal.addEventListener('abort', abort, { once: true })
    stream.on('error', stop)
      .on('data', (chunk) => {
        if (size + chunk.byteLength > bytes.byteLength) {
          stop(new FileTooLarge())
          return
        }
        bytes.set(chunk, size)
        size += chunk.byteLength
      })
      .on('end', () => {
        signal.removeEventListener('abort', abort)
        resolve(bytes.subarray(0, size))
      })
      .resume()
  })
}

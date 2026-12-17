import { RAL } from 'vscode-jsonrpc/browser'

async function* readRequests(stream: ReadableStream<Uint8Array>) {
  const reader = stream.getReader()
  for (;;) {
    const chunk = await reader.read()
    if (chunk.done) return
    yield chunk.value
  }
}

/** Only the WASM server speaks a byte stream. Worker messages carry complete JSON strings. */
export function serverStreams(receive: (message: string) => void) {
  const requests = new TransformStream<Uint8Array, Uint8Array>()
  const writer = requests.writable.getWriter()
  const encoder = new TextEncoder()
  const decoder = new TextDecoder()
  const buffer = RAL().messageBuffer.create('utf-8')
  let length: number | undefined
  return {
    input: readRequests(requests.readable),
    send(message: string) {
      const body = encoder.encode(message)
      const header = encoder.encode(`Content-Length: ${body.length}\r\n\r\n`)
      const frame = new Uint8Array(header.length + body.length)
      frame.set(header)
      frame.set(body, header.length)
      return writer.write(frame)
    },
    output: new WritableStream<Uint8Array>({
      write(chunk) {
        buffer.append(chunk)
        for (;;) {
          if (length === undefined) {
            const headers = buffer.tryReadHeaders(true)
            if (!headers) return
            length = Number(headers.get('content-length'))
            if (!Number.isSafeInteger(length) || length <= 0)
              return Promise.reject(new Error('Invalid LSP Content-Length'))
          }
          const body = buffer.tryReadBody(length)
          if (!body) return
          length = undefined
          receive(decoder.decode(body))
        }
      },
    }),
  }
}

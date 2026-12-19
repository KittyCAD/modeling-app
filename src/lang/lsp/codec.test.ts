import { Codec } from '@kittycad/codemirror-lsp-client'
import { expect, it } from 'vitest'

it.each(['A', '猫', '🚆'])('frames %s with its UTF-8 byte length', (text) => {
  const message = {
    jsonrpc: '2.0',
    method: 'textDocument/didChange',
    params: {
      textDocument: { uri: 'file:///main.kcl', version: 2 },
      contentChanges: [{ text }],
    },
  } as const
  const body = JSON.stringify(message)
  const frame = `Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`

  expect(Codec.encode(message)).toEqual(new TextEncoder().encode(frame))
})

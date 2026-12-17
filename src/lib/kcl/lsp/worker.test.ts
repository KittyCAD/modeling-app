import { serverStreams } from '@src/lib/kcl/lsp/streams'
import { workerTransport } from '@src/lib/kcl/lsp/worker'
import { expect, it, vi } from 'vitest'

it('frames requests by UTF-8 byte length before WASM starts reading', async () => {
  const streams = serverStreams(vi.fn())
  const sent = streams.send('"café"')
  const frame = await streams.input.next()
  await sent
  expect(new TextDecoder().decode(frame.value ?? undefined)).toBe(
    'Content-Length: 7\r\n\r\n"café"'
  )
})

it('forwards replies and notifications across arbitrary header and Unicode splits', async () => {
  const receive = vi.fn()
  const writer = serverStreams(receive).output.getWriter()
  const replies = ['{"id":1,"result":"café"}', '{"method":"kcl/astUpdated"}']
  const encoder = new TextEncoder()
  const bytes = encoder.encode(
    replies
      .map(
        (body) =>
          `Content-Length: ${encoder.encode(body).length}\r\n\r\n${body}`
      )
      .join('')
  )
  const split = bytes.indexOf(0xc3) + 1
  await writer.write(bytes.slice(0, 5))
  await writer.write(bytes.slice(5, split))
  expect(receive).not.toHaveBeenCalled()
  await writer.write(bytes.slice(split))
  expect(receive.mock.calls.flat()).toEqual(replies)
})

it('stops delivering worker messages after unsubscribe', () => {
  const postMessage = vi.fn()
  const worker = { postMessage } as unknown as Worker
  const transport = workerTransport(worker)
  transport.send('{"id":1}')
  expect(postMessage).toHaveBeenCalledExactlyOnceWith('{"id":1}')
  const receive = vi.fn()
  const reply = new MessageEvent('message', { data: '{"id":1,"result":null}' })
  transport.subscribe(receive)
  worker.onmessage?.(reply)
  transport.unsubscribe(receive)
  worker.onmessage?.(reply)
  expect(receive).toHaveBeenCalledExactlyOnceWith(reply.data)
})

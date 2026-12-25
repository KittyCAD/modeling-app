import { Codec, LspWorkerEventType } from '@kittycad/codemirror-lsp-client'
import { workerTransport } from '@src/lib/kcl/lsp/worker'
import { LspWorker } from '@src/lang/lsp/workerTypes'
import { expect, it, vi } from 'vitest'

it('frames Unicode requests by byte length and accepts replies from the KCL worker codec', () => {
  const postMessage = vi.fn()
  const worker = { postMessage } as unknown as Worker
  const transport = workerTransport(worker)
  const message = JSON.stringify({
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: { rootUri: 'file:///café' },
  })
  transport.send(message)
  const [event] = postMessage.mock.calls[0]
  expect(event.worker).toBe(LspWorker.Kcl)
  expect(event.eventType).toBe(LspWorkerEventType.Call)
  expect(new TextDecoder().decode(event.eventData)).toBe(
    `Content-Length: ${new TextEncoder().encode(message).length}\r\n\r\n${message}`
  )
  expect(Codec.decode(event.eventData)).toEqual(JSON.parse(message))
  const receive = vi.fn()
  const response = { jsonrpc: '2.0' as const, id: 1, result: 'café' }
  const reply = new MessageEvent('message', { data: Codec.encode(response) })
  transport.subscribe(receive)
  worker.onmessage?.(reply)
  transport.unsubscribe(receive)
  worker.onmessage?.(reply)
  expect(receive).toHaveBeenCalledExactlyOnceWith(JSON.stringify(response))
})

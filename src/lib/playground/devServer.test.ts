import type { IncomingHttpHeaders } from 'node:http'
import { Readable } from 'node:stream'
import { handleCodexPost } from '@src/lib/playground/devServer'
import { describe, expect, it, vi } from 'vitest'

function localPost(
  headers: IncomingHttpHeaders = {},
  body = ['{"type":"status"}']
) {
  return Object.assign(Readable.from(body.map((s) => Buffer.from(s))), {
    method: 'POST',
    headers: {
      host: 'localhost:5187',
      origin: 'http://localhost:5187',
      'content-type': 'application/json',
      'x-zoo-playground': '1',
      ...headers,
    },
    socket: {
      localPort: 5187,
      localAddress: '127.0.0.1',
      remoteAddress: '127.0.0.1',
    },
  })
}

describe('Playground Codex dev endpoint', () => {
  it.each([
    ['localhost', '::ffff:127.0.0.1'],
    ['127.0.0.1', '127.0.0.1'],
    ['[::1]', '::1'],
  ])('passes along a same-origin request on %s', async (name, address) => {
    const host = name + ':5187'
    const req = localPost({ host, origin: 'http://' + host })
    req.socket.localAddress = address
    req.socket.remoteAddress = address
    const reply = { ok: true, type: 'status', signedIn: true }
    const ask = vi.fn().mockResolvedValue(reply)
    expect(await handleCodexPost(req, ask)).toEqual({
      status: 200,
      body: JSON.stringify(reply),
    })
    expect(ask).toHaveBeenCalledWith({ type: 'status' })
  })

  it.each([
    { origin: undefined },
    { origin: 'null' },
    { origin: 'http://localhost:3000' },
    { origin: 'https://localhost:5187' },
    { host: 'localhost:3000', origin: 'http://localhost:3000' },
    { host: 'example.com:5187', origin: 'http://example.com:5187' },
    { 'x-forwarded-for': '192.0.2.1' },
    { 'sec-fetch-site': 'cross-site' },
    { 'x-zoo-playground': undefined },
  ])('rejects untrusted headers %j', async (headers) => {
    const ask = vi.fn()
    expect(await handleCodexPost(localPost(headers), ask)).toEqual({
      status: 403,
    })
    expect(ask).not.toHaveBeenCalled()
  })

  it('denies remote clients and CORS preflights', async () => {
    const ask = vi.fn()
    const remote = localPost()
    remote.socket.remoteAddress = '192.0.2.1'
    const preflight = localPost()
    preflight.method = 'OPTIONS'
    expect(await handleCodexPost(remote, ask)).toEqual({ status: 403 })
    expect(await handleCodexPost(preflight, ask)).toEqual({ status: 405 })
    expect(ask).not.toHaveBeenCalled()
  })

  it('rejects non-JSON, malformed, encoded and oversized bodies before dispatch', async () => {
    const ask = vi.fn()
    const requests: [ReturnType<typeof localPost>, number][] = [
      [localPost({ 'content-type': 'text/plain' }), 415],
      [localPost({ 'content-encoding': 'gzip' }), 415],
      [localPost({}, ['{']), 400],
      [localPost({ 'content-length': '65537' }), 413],
      [localPost({}, ['"', 'é'.repeat(32768), '"']), 413],
    ]
    for (const [req, status] of requests) {
      expect(await handleCodexPost(req, ask)).toEqual({ status })
    }
    expect(ask).not.toHaveBeenCalled()
  })

  it('keeps host errors private', async () => {
    const ask = vi.fn().mockRejectedValue(new Error('private diagnostics'))
    expect(await handleCodexPost(localPost(), ask)).toEqual({ status: 502 })
  })
})

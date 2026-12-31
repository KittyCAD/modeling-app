import type { IncomingMessage } from 'node:http'
import type { Socket } from 'node:net'
import type { Plugin } from 'vite'
import type { AgentResponse } from '@src/lib/playground/agentProtocol'

const maxBodyBytes = 64 * 1024
const loopback = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1'])
type CodexRequest = (input: unknown) => Promise<AgentResponse>
type CodexHost = { request: CodexRequest; close: () => void }
type LocalRequest = Pick<IncomingMessage, 'method' | 'headers'> & {
  socket: Pick<Socket, 'localPort' | 'remoteAddress' | 'localAddress'>
  iterator(options: { destroyOnReturn: boolean }): AsyncIterable<Uint8Array>
}

function isLocalPage({ socket, headers }: LocalRequest) {
  const { localPort, localAddress, remoteAddress } = socket
  if (
    !localPort ||
    !loopback.has(localAddress ?? '') ||
    !loopback.has(remoteAddress ?? '')
  )
    return false
  if (
    Object.keys(headers).some(
      (h) => h === 'forwarded' || h.startsWith('x-forwarded-')
    )
  )
    return false

  const scheme = 'encrypted' in socket && socket.encrypted ? 'https' : 'http'
  const port =
    localPort === (scheme === 'https' ? 443 : 80) ? '' : ':' + localPort
  return (
    ['localhost', '127.0.0.1', '[::1]'].some(
      (host) => headers.host === host + port
    ) &&
    headers.origin === scheme + '://' + headers.host &&
    (!headers['sec-fetch-site'] ||
      headers['sec-fetch-site'] === 'same-origin') &&
    headers['x-zoo-playground'] === '1'
  )
}

// Validate the HTTP envelope here. The host validates the agent protocol.
export async function handleCodexPost(req: LocalRequest, ask: CodexRequest) {
  if (req.method !== 'POST') return { status: 405 }
  if (!isLocalPage(req)) return { status: 403 }
  if (
    !/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(
      req.headers['content-type'] ?? ''
    ) ||
    req.headers['content-encoding']
  )
    return { status: 415 }
  if (Number(req.headers['content-length']) > maxBodyBytes)
    return { status: 413 }

  let input: unknown
  try {
    const chunks: Uint8Array[] = []
    let size = 0
    // Keep the socket open to send 413 if a chunked request crosses the limit.
    for await (const chunk of req.iterator({ destroyOnReturn: false })) {
      size += chunk.byteLength
      if (size > maxBodyBytes) return { status: 413 }
      chunks.push(chunk)
    }
    input = JSON.parse(
      new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))
    )
  } catch {
    return { status: 400 }
  }
  try {
    return { status: 200, body: JSON.stringify(await ask(input)) }
  } catch {
    // Never pass through CLI diagnostics or credentials.
    return { status: 502 }
  }
}

export function playgroundCodex(createHost: () => CodexHost): Plugin {
  return {
    name: 'playground-codex',
    apply: (_, { command, mode, isPreview }) =>
      command === 'serve' && mode === 'development' && !isPreview,
    configureServer(server) {
      if (!server.httpServer) return
      const host = createHost()
      server.httpServer.once('close', () => host.close())
      // Register before Vite's CORS middleware, including for OPTIONS requests.
      server.middlewares.use((req, res, next) => {
        if (req.url !== '/__zoo_playground/codex') return next()
        handleCodexPost(req, (input) => host.request(input))
          .then(({ status, body }) => {
            res.writeHead(status, {
              'Cache-Control': 'no-store',
              'Content-Type': 'application/json',
              'X-Content-Type-Options': 'nosniff',
            })
            res.end(body)
          })
          .catch(() => res.destroy())
      })
    },
  }
}

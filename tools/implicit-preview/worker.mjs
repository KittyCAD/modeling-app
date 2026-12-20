import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// Only the runner knows the socket and executable. The browser supplies KCL.
export async function startWorker(executable, { cwd } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'zds-kcl-'))
  const address = join(dir, 'engine.sock')
  const server = createServer()
  let child, socket
  const close = async () => {
    socket?.destroy()
    server.close()
    if (child?.pid && child.exitCode === null && !child.signalCode) {
      const stopped = once(child, 'exit')
      const timer = setTimeout(() => child.kill(), 2000)
      await stopped.finally(() => clearTimeout(timer))
    }
    await rm(dir, { recursive: true, force: true })
  }
  try {
    server.listen(address)
    await once(server, 'listening')
    const start = performance.now()
    const connected = once(server, 'connection', {
      signal: AbortSignal.timeout(30000),
    })
    child = spawn(executable, ['--preview-worker', address], {
      cwd,
      stdio: ['ignore', 'inherit', 'inherit'],
    })
    const exited = once(child, 'exit').then(([code]) => {
      throw Error(`Engine exited ${code}`)
    })
    ;[socket] = await Promise.race([connected, exited])
    server.close()
    socket.on('timeout', () => socket.destroy(Error('Engine timeout')))
    socket.setTimeout(30000)
    const chunks = socket[Symbol.asyncIterator]()
    let buffer = Buffer.alloc(0)
    const next = async () => {
      const item = await chunks.next()
      if (item.done) {
        throw Error('Engine closed the stream')
      }
      buffer = buffer.length ? Buffer.concat([buffer, item.value]) : item.value
    }
    const header = async () => {
      while (!buffer.includes(10)) {
        if (buffer.length > 16384) {
          throw Error('Invalid response')
        }
        await next()
      }
      const end = buffer.indexOf(10)
      const result = JSON.parse(buffer.subarray(0, end).toString())
      buffer = buffer.subarray(end + 1)
      return result
    }
    if ((await header()).ready !== 1) {
      throw Error('Worker failed handshake')
    }
    socket.setTimeout(0)
    let id = 0,
      busy = false
    return {
      close,
      startupMs: performance.now() - start,
      async run({ revision, mode, source, snapshot = true }) {
        if (busy) {
          throw Error('Overlapping requests')
        }
        if (
          !Number.isSafeInteger(revision) ||
          revision < 1 ||
          !['field', 'native'].includes(mode) ||
          typeof source !== 'string' ||
          typeof snapshot !== 'boolean'
        ) {
          throw Error('Invalid edit')
        }
        const line = `${JSON.stringify({ id: ++id, revision, mode, source, ...(snapshot ? {} : { snapshot }) })}\n`
        if (Buffer.byteLength(line) > 256 * 1024) {
          throw Error('Source too large')
        }
        busy = true
        try {
          const start = performance.now()
          socket.setTimeout(90000)
          socket.write(line)
          const h = await header()
          if (
            h.id !== id ||
            h.mode !== mode ||
            h.revision !== revision ||
            !Number.isSafeInteger(h.bytes) ||
            h.bytes < 0 ||
            h.bytes > 32 * 1024 * 1024
          ) {
            throw Error('Invalid Engine response')
          }
          // Large native snapshots arrive in several chunks. Avoid repeatedly
          // copying the entire prefix as each new chunk arrives.
          const body = Buffer.allocUnsafe(h.bytes)
          let offset = 0
          while (offset < body.length) {
            if (!buffer.length) {
              await next()
            }
            const copied = buffer.copy(body, offset)
            offset += copied
            buffer = buffer.subarray(copied)
          }
          const payload = body.toString('base64')
          return { ...h, payload, workerRoundTripMs: performance.now() - start }
        } finally {
          socket.setTimeout(0)
          busy = false
        }
      },
    }
  } catch (error) {
    await close()
    throw error
  }
}

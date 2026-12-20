import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const HEADER_LIMIT = 32 * 1024
const REQUEST_LIMIT = 256 * 1024
const PAYLOAD_LIMIT = 32 * 1024 * 1024
const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
const jpegSignature = Buffer.from([255, 216, 255])

function readFrames(socket) {
  const chunks = socket[Symbol.asyncIterator]()
  let buffer = Buffer.alloc(0)

  async function next() {
    const result = await chunks.next()
    if (result.done) throw new Error('Screenshot worker closed the stream')
    buffer = buffer.length
      ? Buffer.concat([buffer, result.value])
      : result.value
  }

  return {
    async header() {
      let end = buffer.indexOf(10)
      while (end < 0) {
        if (buffer.length >= HEADER_LIMIT)
          throw new Error('Oversize screenshot header')
        await next()
        end = buffer.indexOf(10)
      }
      if (end >= HEADER_LIMIT) throw new Error('Oversize screenshot header')
      const header = JSON.parse(buffer.subarray(0, end).toString())
      buffer = buffer.subarray(end + 1)
      return header
    },
    async body(length) {
      const data = Buffer.alloc(length)
      let offset = 0
      while (offset < length) {
        if (!buffer.length) await next()
        const copied = buffer.copy(data, offset)
        offset += copied
        buffer = buffer.subarray(copied)
      }
      return data
    },
  }
}

export async function startScreenshotWorker(
  executable,
  args,
  imageFormat,
  { cwd } = {}
) {
  const signature = imageFormat === 'png' ? pngSignature : jpegSignature
  const directory = await mkdtemp(join(tmpdir(), 'keeper-offscreen-'))
  const address = join(directory, 'worker.sock')
  const server = createServer()
  let child, socket
  const close = async () => {
    socket?.destroy()
    server.close()
    if (child?.pid && child.exitCode === null && child.signalCode === null) {
      const stopped = once(child, 'exit')
      const kill = setTimeout(() => child.kill('SIGKILL'), 2000)
      await stopped.finally(() => clearTimeout(kill))
    }
    await rm(directory, { recursive: true, force: true })
  }

  try {
    server.listen(address)
    await once(server, 'listening')
    const started = performance.now()
    const connection = once(server, 'connection', {
      signal: AbortSignal.timeout(60000),
    })
    child = spawn(executable, args(address), {
      cwd,
      stdio: ['ignore', 'inherit', 'inherit'],
    })
    const exit = once(child, 'exit').then(([code, signal]) => {
      throw new Error(
        `Screenshot worker exited before ready (${code ?? signal})`
      )
    })
    ;[socket] = await Promise.race([connection, exit])
    server.close()
    socket.on('timeout', () =>
      socket.destroy(new Error('Screenshot worker timeout'))
    )
    const reader = readFrames(socket)
    socket.setTimeout(60000)
    const ready = await reader.header()
    if (ready.ready !== 1) throw new Error('Screenshot worker failed handshake')
    socket.setTimeout(0)
    let id = 0
    let busy = false
    return {
      ready,
      startupMs: performance.now() - started,
      close,
      async run(request, payload) {
        const { revision, views } = request
        if (busy || socket.destroyed)
          throw new Error('Screenshot worker unavailable')
        if (
          !Number.isSafeInteger(revision) ||
          revision < 1 ||
          !Array.isArray(views)
        )
          throw new Error('Invalid screenshot request')
        const line = `${JSON.stringify({
          ...request,
          id: ++id,
          ...(payload ? { bytes: payload.length } : {}),
        })}\n`
        if (
          Buffer.byteLength(line) > REQUEST_LIMIT ||
          payload?.length > PAYLOAD_LIMIT
        )
          throw new Error('Oversize screenshot request')

        busy = true
        const start = performance.now()
        socket.setTimeout(120000)
        try {
          socket.write(line)
          if (payload) socket.write(payload)
          const head = await reader.header()
          if (
            head.id !== id ||
            head.revision !== revision ||
            !Number.isSafeInteger(head.bytes) ||
            head.bytes < 0 ||
            head.bytes > PAYLOAD_LIMIT ||
            !Array.isArray(head.images)
          )
            throw new Error('Invalid screenshot response')
          if (head.error) {
            if (head.bytes !== 0 || head.images.length !== 0)
              throw new Error('Failed screenshot request returned images')
          } else if (
            head.images.length !== views.length ||
            head.images.some(
              (image, index) =>
                image.view !== views[index] ||
                !Number.isSafeInteger(image.bytes) ||
                image.bytes <= 0
            ) ||
            head.images.reduce((sum, image) => sum + image.bytes, 0) !==
              head.bytes
          ) {
            throw new Error('Wrong image order or size')
          }
          const body = await reader.body(head.bytes)
          let offset = 0
          const images = head.images.map((image) => {
            const bytes = body.subarray(offset, offset + image.bytes)
            if (!bytes.subarray(0, signature.length).equals(signature))
              throw new Error('Unexpected screenshot image format')
            offset += image.bytes
            return {
              ...image,
              format: imageFormat,
              data: bytes.toString('base64'),
            }
          })
          return {
            ...head,
            images,
            workerRoundTripMs: performance.now() - start,
          }
        } catch (error) {
          socket.destroy()
          throw error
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

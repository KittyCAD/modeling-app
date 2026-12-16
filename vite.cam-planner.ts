import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { Plugin } from 'vite'

/** Only the local dev server knows where the private artifact lives. Read
 * it on every request so replacing a build needs no Vite restart. */
export function camPlanner(): Plugin {
  return {
    name: 'cam-planner',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        if (req.url !== '/__cam/facing_v1.wasm') return next()
        res.setHeader('Cache-Control', 'private, no-store')
        res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
        const peer = req.socket.remoteAddress
        if (
          req.method !== 'GET' ||
          !['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(peer ?? '') ||
          !/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(
            req.headers.host ?? ''
          ) ||
          req.headers['sec-fetch-site'] !== 'same-origin'
        ) {
          res.writeHead(403).end()
          return
        }
        try {
          const source =
            process.env.ZDS_CAM_PLANNER ??
            join(
              homedir(),
              '.local/share/zds-cam/target/wasm32-unknown-unknown/release/cam_preview.wasm'
            )
          const bytes = source.startsWith('https://')
            ? await download(source)
            : await readFile(source)
          if (bytes.readUInt32BE(0) !== 0x0061736d)
            throw new Error('Expected WASM')
          res.writeHead(200, { 'Content-Type': 'application/wasm' }).end(bytes)
        } catch {
          res.writeHead(503).end()
        }
      })
    },
  }
}

async function download(url: string) {
  const response = await fetch(url, {
    redirect: 'error',
    cache: 'no-store',
    signal: AbortSignal.timeout(15000),
  })
  if (!response.ok) throw new Error('CAM artifact unavailable')
  return Buffer.from(await response.arrayBuffer())
}

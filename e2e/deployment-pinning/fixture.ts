/* eslint-disable no-restricted-imports -- This isolated production fixture uses real local module paths rather than application aliases. */
import {
  mkdtemp,
  cp,
  mkdir,
  writeFile,
  readFile,
  rm,
  realpath,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve, extname, dirname } from 'node:path'
import { createServer } from 'node:http'
import { fileURLToPath } from 'node:url'
import { build } from 'vite'
import { vercelDeploymentPinning } from '../../vite.deployment-pinning.mjs'

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..')

/** Two immutable deployments behind one mutable domain, with Vercel's documented dpl routing. */
export async function deploymentFixture(pinned = true) {
  const root = await realpath(
    await mkdtemp(join(tmpdir(), 'zds-deployment-pinning-'))
  )
  const deployments = new Map<string, string>()
  const requests: Array<{
    path: string
    pin: string | null
    deployment: string
  }> = []
  let active = 'dpl_A'
  try {
    for (const [label, value] of [
      ['A', 1],
      ['B', 2],
    ] as const) {
      const directory = join(root, label)
      await cp(join(projectRoot, 'e2e/deployment-pinning/fixture'), directory, {
        recursive: true,
      })
      await mkdir(join(directory, 'public'))
      await writeFile(join(directory, 'public/payload.txt'), label)
      await writeFile(
        join(directory, 'public/public.css'),
        'body { background-image: url(./public-icon.svg); }'
      )
      await writeFile(
        join(directory, 'public/public-icon.svg'),
        '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>'
      )
      await writeFile(
        join(directory, 'public/icon.svg'),
        '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"><rect width="1" height="1"/></svg>'
      )
      await writeFile(
        join(directory, 'public/fixture.wasm'),
        new Uint8Array([
          0,
          97,
          115,
          109,
          1,
          0,
          0,
          0,
          1,
          5,
          1,
          96,
          0,
          1,
          127,
          3,
          2,
          1,
          0,
          7,
          9,
          1,
          5,
          118,
          97,
          108,
          117,
          101,
          0,
          0,
          10,
          6,
          1,
          4,
          0,
          65,
          value,
          11,
        ])
      )
      await build({
        configFile: false,
        root: directory,
        logLevel: 'silent',
        define: { __DEPLOYMENT_LABEL__: JSON.stringify(label) },
        resolve: { alias: { '@src': join(projectRoot, 'src') } },
        plugins: [
          pinned
            ? vercelDeploymentPinning({
                VERCEL: '1',
                VERCEL_SKEW_PROTECTION_ENABLED: '1',
                VERCEL_DEPLOYMENT_ID: `dpl_${label}`,
              })
            : undefined,
        ],
        build: { target: 'es2022', sourcemap: true, assetsInlineLimit: 0 },
        worker: { format: 'es' },
      })
      deployments.set(`dpl_${label}`, join(directory, 'dist'))
    }
    const server = createServer((request, response) => {
      void (async () => {
        const url = new URL(request.url ?? '/', 'http://fixture.invalid')
        const pin = url.searchParams.get('dpl')
        const selected = url.pathname === '/' ? active : (pin ?? active)
        requests.push({ path: url.pathname, pin, deployment: selected })
        response.setHeader('Cache-Control', 'no-store')
        if (url.pathname === '/')
          response.setHeader(
            'Set-Cookie',
            `__vdpl=${active}; Path=/; SameSite=Lax`
          )
        const directory = deployments.get(selected)
        const filename = resolve(
          directory ?? root,
          `.${url.pathname === '/' ? '/index.html' : url.pathname}`
        )
        if (!directory || !filename.startsWith(`${directory}/`)) {
          response.writeHead(404).end()
          return
        }
        try {
          const content = await readFile(filename)
          response.setHeader(
            'Content-Type',
            (
              {
                '.js': 'text/javascript',
                '.css': 'text/css',
                '.html': 'text/html',
                '.svg': 'image/svg+xml',
                '.wasm': 'application/wasm',
              } as Record<string, string>
            )[extname(filename)] ?? 'text/plain'
          )
          response.end(content)
        } catch {
          response.writeHead(404).end()
        }
      })()
    })
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(0, '127.0.0.1', resolve)
    })
    const address = server.address()
    if (!address || typeof address === 'string')
      throw new Error('Missing fixture address')
    return {
      root,
      deployments,
      requests,
      origin: `http://127.0.0.1:${address.port}`,
      deploy: () => {
        active = 'dpl_B'
      },
      close: async () => {
        server.closeAllConnections()
        await new Promise<void>((resolve, reject) =>
          server.close((error) => (error ? reject(error) : resolve()))
        )
        await rm(root, { recursive: true, force: true })
      },
    }
  } catch (error) {
    await rm(root, { recursive: true, force: true })
    throw error
  }
}

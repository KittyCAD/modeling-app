import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import type { Plugin } from 'vite'

const directory = 'live-extension'
const sources = new Map(
  ['index.ts', 'labels.ts'].map((name) => [
    name, fileURLToPath(new URL(`./extension/${name}`, import.meta.url)),
  ]),
)

// The browser compiles these files, so development and build serve their original source.
export function demoSourceAssets(): Plugin {
  return {
    name: 'demo-source-assets',
    configureServer(server) {
      server.middlewares.use(`${server.config.base}${directory}`, async (request, response, next) => {
        const filename = new URL(request.url ?? '/', 'http://localhost').pathname.slice(1)
        const source = sources.get(filename)
        if (!source || request.method !== 'GET') return next()
        try {
          const text = await readFile(source, 'utf8')
          response.setHeader('Content-Type', 'text/plain; charset=utf-8')
          response.end(text)
        } catch (error) {
          next(error)
        }
      })
    },
    async buildStart() {
      if (this.environment.mode !== 'build') return
      for (const [name, source] of sources) {
        this.addWatchFile(source)
        this.emitFile({
          type: 'asset',
          fileName: `${directory}/${name}`,
          source: await readFile(source),
        })
      }
    },
  }
}

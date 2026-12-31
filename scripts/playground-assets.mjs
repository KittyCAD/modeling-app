import { mkdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { build } from 'vite'
import { playgroundExamples } from './playground-examples.mjs'
import { playgroundPages } from './playground-pages.mjs'
import { projectSeed } from './playground-seed.mjs'

// Keep user projects out of the app bundle. Both packaged and development
// ZDS start new projects from the same checked-in game as the desktop build.
async function buildAssets() {
  const output = await build({
    configFile: 'vite.playground.config.ts',
    logLevel: 'error',
    build: { write: false },
  })
  const html = output.output.find(
    (asset) => asset.fileName === 'playground.html'
  )
  if (html?.type !== 'asset') {
    throw new Error('Missing Playground HTML')
  }
  const pages = playgroundPages(String(html.source))
  return {
    'world.html': pages['world.html'],
    'draft.html': pages['draft.html'],
    'world.json': JSON.stringify(await projectSeed()),
    'examples.json': JSON.stringify(await playgroundExamples()),
  }
}

/** @returns {import('vite').Plugin} */
export function playgroundAssets() {
  return {
    name: 'zds-playground-assets',
    async generateBundle() {
      for (const [fileName, source] of Object.entries(await buildAssets())) {
        this.emitFile({ type: 'asset', fileName, source })
      }
    },
    async configureServer(server) {
      // Main reads the seed and loads draft previews from disk even in dev.
      // Serve the frame before Vite can inject its HMR script into hashed HTML.
      const assets = await buildAssets()
      const directory = resolve(server.config.root, server.config.build.outDir)
      await mkdir(directory, { recursive: true })
      for (const [fileName, source] of Object.entries(assets)) {
        await writeFile(join(directory, fileName), source)
      }
      server.middlewares.use((req, res, next) => {
        if (req.url !== '/world.html') {
          return next()
        }
        res.setHeader('Content-Type', 'text/html; charset=utf-8')
        res.end(assets['world.html'])
      })
    },
  }
}

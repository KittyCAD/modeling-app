import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { build } from 'vite'
import { build as packageApp, Platform } from 'electron-builder'
import electron from 'electron/package.json' with { type: 'json' }
import { projectSeed, worldSeed } from '../scripts/playground-seed.mjs'
import { playgroundPages } from '../scripts/playground-pages.mjs'

// Editions have separate Electron profiles and builds. Only the selected
// project determines which Git history and chat archive the app opens.
const edition = process.env.PLAYGROUND_EDITION
if (edition && !/^[A-Za-z][A-Za-z0-9]{0,30}$/.test(edition)) {
  throw new Error('Use a single alphanumeric name for PLAYGROUND_EDITION.')
}
const suffix = edition ? '-' + edition.toLowerCase() : ''
const productName = 'Zoo Playground' + (edition ? ' ' + edition : '')
// Keep the existing ZDS app identity, updates and KCL file associations separate.
// Stage outside the monorepo so the packager doesn't collect ZDS dependencies.
const projectDir = await mkdtemp(resolve(tmpdir(), 'zoo-playground-app-'))
try {
  const source = resolve('src/lib/playground/standalone')
  for (const entry of ['main', 'preload']) {
    await build({
      configFile: false,
      resolve: { alias: { '@src': resolve('src') } },
      build: {
        outDir: projectDir,
        copyPublicDir: false,
        emptyOutDir: entry === 'main',
        target: 'node22',
        lib: {
          entry: resolve(source, entry + '.ts'),
          formats: ['cjs'],
          fileName: () => entry + '.cjs',
        },
        rolldownOptions: { external: ['electron', /^node:/] },
      },
    })
  }

  await writeFile(
    resolve(projectDir, 'world.json'),
    JSON.stringify(await worldSeed())
  )
  await writeFile(
    resolve(projectDir, 'project.json'),
    JSON.stringify(await projectSeed())
  )
  // Game scripts run only in the opaque sandboxed child, with no native bridge.
  const html = await readFile('build/playground/playground.html', 'utf8')
  for (const [name, contents] of Object.entries(playgroundPages(html))) {
    await writeFile(resolve(projectDir, name), contents)
  }
  await writeFile(
    resolve(projectDir, 'package.json'),
    JSON.stringify({
      name: 'zoo-playground' + suffix,
      productName,
      description: 'Pinewater Lake game design workshop',
      version: '0.1.0',
      main: 'main.cjs',
      private: true,
      author: 'Zoo Corporation',
    })
  )

  await packageApp({
    projectDir,
    targets: Platform.WINDOWS.createTarget('dir'),
    publish: 'never',
    config: {
      extends: null,
      appId: 'dev.zoo.playground' + suffix,
      directories: {
        output: resolve(
          process.env.PLAYGROUND_OUTPUT || 'out/playground' + suffix
        ),
      },
      electronVersion: electron.version,
      electronDist: process.env.PLAYGROUND_ELECTRON_DIST,
      npmRebuild: false,
      asar: true,
      files: [
        '*.cjs',
        'playground.html',
        'world.html',
        'draft.html',
        'world.json',
        'project.json',
        'package.json',
        '!node_modules/**',
      ],
      win: { icon: resolve('assets/icon.ico'), signExecutable: false },
    },
  })
} finally {
  await rm(projectDir, { recursive: true, force: true, maxRetries: 2 })
}

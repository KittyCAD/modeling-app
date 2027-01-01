import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import type { Plugin } from 'vite'
import JSZip from 'jszip'

// Keep the engine out of Git, the app entry and production builds. A preview
// serves both files from its own origin. No browser requests go to GitHub.
const tag = 'wasm-v2.4.2-patch24'
const checksums = {
  'slicer.js':
    '14f811376d71bdfee6703cc57ff96e06d9e9f95c987434c1638d3398593e295b',
  'slicer.wasm':
    'd245cfb01d20dfe964f54a5146c1362ed7bc4dc53c595338d9cb39f99910b8cf',
}

async function download(url: string) {
  const response = await fetch(url, { signal: AbortSignal.timeout(90_000) })
  if (!response.ok)
    return Promise.reject(
      new Error('OrcaWasm download failed (' + response.status + ')')
    )
  return Buffer.from(await response.arrayBuffer())
}

async function engineFile(name: keyof typeof checksums) {
  const cache = process.env.ZOO_ORCA_ASSETS
  const url =
    'https://github.com/Hiosdra/OrcaWasm/releases/download/' + tag + '/' + name
  let data: Buffer | undefined
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      if (cache) {
        data = await readFile(cache + '/' + name)
      } else {
        data = await download(url)
      }
      break
    } catch (error) {
      if (cache || attempt === 2) return Promise.reject(error)
      await new Promise((resolve) => setTimeout(resolve, 1000 * (attempt + 1)))
    }
  }
  if (
    !data ||
    createHash('sha256').update(data).digest('hex') !== checksums[name]
  )
    return Promise.reject(new Error('Unexpected checksum for OrcaWasm ' + name))
  return data
}

export function orcaPreview(): Plugin {
  const prefix = '3d-printing/' + tag + '/'
  return {
    name: 'zoo-printing-engine',
    apply: 'build',
    async generateBundle() {
      const [js, wasm] = await Promise.all([
        engineFile('slicer.js'),
        engineFile('slicer.wasm'),
      ])
      this.emitFile({
        type: 'asset',
        fileName: prefix + 'slicer.js',
        source: js.toString('utf8') + '\nexport default OrcaModule;\n',
      })
      this.emitFile({
        type: 'asset',
        fileName: prefix + 'slicer.wasm',
        source: wasm,
      })
      for (const id of ['x1c', 'p1s']) {
        // Reuse only the complete native machine, process and filament settings.
        // No mesh, toolpath or estimate from the example plate is included.
        const path = 'src/lib/printing/samples/block-' + id + '-1.gcode.3mf'
        const archive = await JSZip.loadAsync(await readFile(path))
        const settings = await archive
          .file('Metadata/project_settings.config')
          ?.async('string')
        if (!settings)
          return Promise.reject(
            new Error('Missing OrcaSlicer profile in ' + path)
          )
        this.emitFile({
          type: 'asset',
          fileName: prefix + id + '.json',
          source: settings,
        })
      }
      for (const name of ['LICENSE', 'NOTICE.md']) {
        const source = await readFile('src/lib/printing/orcawasm/' + name)
        this.emitFile({
          type: 'asset',
          fileName: prefix + name + '.txt',
          source,
        })
      }
    },
  }
}

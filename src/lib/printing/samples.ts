import plates from '@src/lib/printing/plates.json'
import { toolpaths } from '@src/lib/printing/toolpaths'
import JSZip from 'jszip'

export const parts = {
  mount: { name: 'Bearing mount', size: [88, 34, 50], supports: 'Tree' },
  block: { name: 'Calibration block', size: [20, 20, 10], supports: 'Off' },
}

export const profiles = {
  x1c: {
    model: 'X1 Carbon',
    filament: 'Bambu PLA Basic',
    slot: 'A2',
    color: '#FAFAFA',
    layer: '0.20 mm',
    infill: '15%',
    plate: 'Textured PEI',
  },
  p1s: {
    model: 'P1S',
    filament: 'Bambu PETG HF',
    slot: 'A3',
    color: '#4499CC',
    layer: '0.24 mm',
    infill: '25%',
    plate: 'Smooth PEI',
  },
} as const

export type Selection = {
  part: keyof typeof parts
  profile: keyof typeof profiles
  copies: 1 | 2 | 3
}

// Vite emits same-origin, content-addressed sample URLs. Only the selected
// plate is fetched. This entry has no connection to a printer or slicer.
const assets = import.meta.glob<string>('./samples/*', {
  eager: true,
  query: '?url&no-inline',
  import: 'default',
})

async function read(name: string, signal: AbortSignal) {
  const response = await fetch(assets['./samples/' + name], { signal })
  if (!response.ok) return Promise.reject(new Error('Sample unavailable'))
  return response.arrayBuffer()
}

export async function loadPlate(
  { part, profile, copies }: Selection,
  signal: AbortSignal
) {
  const id = `${part}-${profile}-${copies}` as const
  const estimate = plates[id]
  const name = id + '.gcode.3mf'
  const [archive, stl] = await Promise.all([
    read(name, signal),
    read(part + '.stl', signal),
  ])
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', archive))
  const hash = Array.from(digest, (n) => n.toString(16).padStart(2, '0')).join(
    ''
  )
  if (hash !== estimate.sha256)
    return Promise.reject(new Error('Plate data does not match the sample'))
  signal.throwIfAborted()
  const zip = await JSZip.loadAsync(archive)
  const gcode = await zip.file('Metadata/plate_1.gcode')?.async('uint8array')
  if (!gcode) return Promise.reject(new Error('Missing toolpaths'))
  const paths = await toolpaths(
    gcode,
    estimate.layers,
    profiles[profile].model,
    signal
  )
  return {
    name,
    estimate,
    mesh: { stl: new Uint8Array(stl), size: parts[part].size },
    paths,
    archive,
  }
}

export type Plate = Awaited<ReturnType<typeof loadPlate>>

export function download(plate: Plate) {
  saveFile(plate.name, new Blob([plate.archive], { type: 'model/3mf' }))
}

export function saveFile(name: string, file: Blob) {
  const a = document.createElement('a')
  const url = URL.createObjectURL(file)
  a.href = url
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 30_000)
}

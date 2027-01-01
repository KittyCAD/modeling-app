import {
  type Placement,
  printSize,
  quarterTurn,
  upright,
  validPlacement,
} from '@src/lib/printing/orientation'
import {
  buildHeight,
  buildSize,
  cutter,
  type Estimate,
  type Model,
} from '@src/lib/printing/print'
import type { Paths } from '@src/lib/printing/toolpaths'

export const orcaTag = 'wasm-v2.4.2-patch24'
export const orcaRoot = '/3d-printing/' + orcaTag + '/'
export const maxCopies = 9
export const heights = [0.12, 0.16, 0.2, 0.24, 0.28]
export const textures = ['gyroid', 'grid', 'cubic', 'rectilinear'] as const
export const seams = ['aligned', 'back', 'nearest', 'random'] as const
export type Settings = Placement & {
  printer: 'x1c' | 'p1s'
  material: 'pla' | 'petg'
  copies: number
  layerHeight: number
  infill: number
  supports: 'off' | 'tree' | 'normal'
  plateOnly: boolean
  plate: 'textured' | 'smooth'
  walls: number
  generator: 'arachne' | 'classic'
  top: number
  bottom: number
  pattern: (typeof textures)[number]
  seam: (typeof seams)[number]
  brim: 'auto' | 'none' | '3' | '5' | '8'
}
export type MeshInput = { stl: Uint8Array; label?: string }
export type SliceInput = MeshInput & {
  additional?: MeshInput[]
  settings: Settings
}
export type Output = {
  gcode: Uint8Array
  project: Uint8Array
  paths: Paths
  estimate: Estimate
}
export type SliceMessage =
  | { type: 'SLICE_PROGRESS'; percent: number; stage: string }
  | { type: 'progress'; stage: string }
  | { type: 'error'; message: string }
  | { type: 'done'; output: Output }

export function defaultSettings(printer: Settings['printer']): Settings {
  return {
    printer,
    material: printer === 'x1c' ? 'pla' : 'petg',
    copies: 1,
    layerHeight: printer === 'x1c' ? 0.2 : 0.24,
    infill: printer === 'x1c' ? 15 : 25,
    supports: 'off',
    plateOnly: false,
    plate: printer === 'x1c' ? 'textured' : 'smooth',
    frame: upright,
    scale: 100,
    pattern: 'gyroid',
    generator: 'arachne',
    walls: 2,
    top: 5,
    bottom: 3,
    seam: 'aligned',
    brim: 'auto',
  }
}

export function printerModel(printer: Settings['printer']): Model {
  return printer === 'x1c' ? 'X1 Carbon' : 'P1S'
}

function between(n: number, min: number, max: number) {
  return Number.isInteger(n) && n >= min && n <= max
}

export function validateSettings(s: Settings): Error | undefined {
  if (
    !['x1c', 'p1s'].includes(s.printer) ||
    !['pla', 'petg'].includes(s.material) ||
    !['smooth', 'textured'].includes(s.plate)
  )
    return new Error('Choose a printer, filament and build plate.')
  if (!between(s.copies, 1, maxCopies))
    return new Error('Choose between one and nine copies.')
  if (!validPlacement(s))
    return new Error('Choose a valid rotation and a scale from 10% to 300%.')
  if (
    !heights.includes(s.layerHeight) ||
    !between(s.infill, 0, 100) ||
    !textures.includes(s.pattern)
  )
    return new Error('Check layer height and infill.')
  if (
    !between(s.walls, 1, 6) ||
    !between(s.top, 0, 10) ||
    !between(s.bottom, 0, 10) ||
    !['classic', 'arachne'].includes(s.generator) ||
    !seams.includes(s.seam)
  )
    return new Error('Check the walls, shells and seam position.')
  if (
    !['off', 'tree', 'normal'].includes(s.supports) ||
    typeof s.plateOnly !== 'boolean' ||
    !['auto', 'none', '3', '5', '8'].includes(s.brim)
  )
    return new Error('Check the support and brim settings.')
}

export type Position = { x: number; y: number }

function plateSpacing(settings: Settings) {
  const brim =
    settings.brim === 'auto' || settings.brim === 'none'
      ? 0
      : Number(settings.brim)
  const margin = 3 + brim
  const gap = Math.max(settings.supports === 'off' ? 10 : 18, 2 * brim + 4)
  return { gap, margin }
}

// Both preview machines reserve the front left corner for the cutter.
// Keep transforms in millimetres and never rescale a design to make it fit.
export function arrange(
  size: number[],
  settings: Settings
): Position[] | Error {
  const [width, depth, height] = size
  const bed = buildSize(printerModel(settings.printer))
  const copies = settings.copies
  const invalid = validateSettings(settings)
  if (invalid) return invalid
  if (
    size.length !== 3 ||
    size.some((n) => !Number.isFinite(n) || n <= 0) ||
    width > bed ||
    depth > bed
  ) {
    return new Error(
      'This solid exceeds the 256 mm square bed. Rotate it or reduce the scale.'
    )
  }
  if (height > buildHeight + 0.0001)
    return new Error(
      'This part exceeds the 250 mm printable height. Rotate it or reduce the scale.'
    )
  if (height < 0.2 - 0.0001)
    return new Error('The part is thinner than the 0.20 mm first layer.')
  const { gap, margin } = plateSpacing(settings)
  const layouts = Array.from({ length: copies }, (_, i) => {
    const columns = i + 1
    const rows = Math.ceil(copies / columns)
    const w = columns * (width + gap) - gap
    const d = rows * (depth + gap) - gap
    return { columns, rows, w, d }
  }).sort((a, b) => Math.max(a.w, a.d) - Math.max(b.w, b.d))
  for (const { columns, w, d } of layouts) {
    for (const [left, front] of [
      [0, 0],
      [cutter.x, 0],
      [0, cutter.y],
    ]) {
      if (w + 2 * margin + left > bed || d + 2 * margin + front > bed) continue
      const positions = Array.from({ length: copies }, (_, i) => {
        const col = i % columns
        const row = Math.floor(i / columns)
        const count = Math.min(columns, copies - row * columns)
        return {
          x: (left + bed) / 2 + (col - (count - 1) / 2) * (width + gap),
          y: (front + bed - d + depth) / 2 + row * (depth + gap),
        }
      })
      if (
        positions.every(
          (p) =>
            p.x - width / 2 >= cutter.x + margin ||
            p.y - depth / 2 >= cutter.y + margin
        )
      )
        return positions
    }
  }
  return new Error(
    copies === 1
      ? 'This solid needs more clearance from the plate edges or cutter.'
      : 'These copies need more room on the plate. Reduce the number of copies.'
  )
}

// Pack differently sized solids in rows. For up to nine objects we can
// evaluate every row break in either direction, after sorting by depth.
// The single-body check keeps all the same plate and cutter clearances.
export function arrangePlate(
  sizes: number[][],
  settings: Settings
): Position[][] | Error {
  if (!sizes.length || sizes.length * settings.copies > maxCopies)
    return new Error(
      'Place up to nine pieces per plate. Reduce copies or remove a solid.'
    )
  if (sizes.length === 1) {
    const positions = arrange(sizes[0], settings)
    return positions instanceof Error ? positions : [positions]
  }
  const invalid = validateSettings(settings)
  if (invalid) return invalid
  const one = { ...settings, copies: 1 }
  for (const size of sizes) {
    const fit = arrange(size, one)
    if (fit instanceof Error) return fit
  }
  const { gap } = plateSpacing(settings)
  const height = Math.max(...sizes.map((size) => size[2]))
  let best: Position[][] | undefined
  let score = Infinity
  for (const swap of [false, true]) {
    const items = sizes
      .flatMap((s, index) =>
        Array.from({ length: settings.copies }, () => ({
          index,
          w: s[swap ? 1 : 0],
          d: s[swap ? 0 : 1],
        }))
      )
      .sort((a, b) => b.d - a.d || b.w - a.w)
    for (let breaks = 0; breaks < 1 << (items.length - 1); breaks++) {
      const rows: {
        start: number
        end: number
        width: number
        depth: number
      }[] = []
      let width = 0,
        depth = -gap,
        row = -gap,
        start = 0
      for (const [i, item] of items.entries()) {
        row += gap + item.w
        if (i === items.length - 1 || breaks & (1 << i)) {
          rows.push({ start, end: i + 1, width: row, depth: items[start].d })
          width = Math.max(width, row)
          depth += gap + items[start].d
          start = i + 1
          row = -gap
        }
      }
      const cost = Math.max(width, depth) + 0.1 * (width + depth)
      if (cost >= score || width > 256 || depth > 256) continue
      const at = arrange(
        swap ? [depth, width, height] : [width, depth, height],
        one
      )
      if (at instanceof Error) continue
      const origin = at[0]
      const result: Position[][] = sizes.map(() => [])
      let y = -depth / 2
      for (const shelf of rows) {
        let x = -shelf.width / 2
        for (let i = shelf.start; i < shelf.end; i++) {
          const item = items[i]
          const u = x + item.w / 2,
            v = y + shelf.depth / 2
          result[item.index].push({
            x: origin.x + (swap ? v : u),
            y: origin.y + (swap ? u : v),
          })
          x += item.w + gap
        }
        y += shelf.depth + gap
      }
      best = result
      score = cost
    }
  }
  return (
    best ??
    new Error(
      'These solids need more room. Reduce copies or scale, or remove a solid.'
    )
  )
}

// Offer an explicit, uniform reduction only. A plate can also be too
// small to print, so start the search at its first valid layer height.
export function fitScale(sizes: number[][], settings: Settings) {
  if (
    !sizes.length ||
    validateSettings(settings) ||
    sizes.length * settings.copies > maxCopies
  )
    return
  const fits = (scale: number) => {
    const next = { ...settings, scale }
    return !(
      arrangePlate(
        sizes.map((s) => printSize(s, next)),
        next
      ) instanceof Error
    )
  }
  if (fits(settings.scale)) return
  const z = Math.abs(settings.frame[2]) - 1
  // Tenths of a percent. The first layer is always 0.20 mm.
  let low = Math.max(100, ...sizes.map((size) => Math.ceil(200 / size[z])))
  let high = Math.ceil(settings.scale * 10) - 1
  if (low > high || !fits(low / 10)) return
  while (low < high) {
    const mid = Math.ceil((low + high) / 2)
    if (fits(mid / 10)) low = mid
    else high = mid - 1
  }
  return low / 10
}

// Try each permutation of the source axes, preferring the current face on
// ties. Fit is evaluated at the requested scale and quantity.
export function lowestPlacement(
  size: number[],
  settings: Settings,
  others: number[][] = []
) {
  const current = settings.frame
  const candidates = [
    current,
    quarterTurn(current, 'X'),
    quarterTurn(current, 'Y'),
  ]
    .flatMap((frame) => [frame, quarterTurn(frame, 'Z')])
    .map((frame) => {
      const next = { ...settings, frame }
      const dims = [size, ...others].map((s) => printSize(s, next))
      return {
        frame,
        height: Math.max(...dims.map((d) => d[2])),
        layout: arrangePlate(dims, next),
      }
    })
    .filter((p) => !(p.layout instanceof Error))
    .sort((a, b) => a.height - b.height)
  return candidates[0]?.frame
}

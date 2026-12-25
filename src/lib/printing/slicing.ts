import { buildSize, type Estimate, type Model } from '@src/lib/printing/print'
import type { Paths } from '@src/lib/printing/toolpaths'

export const orcaTag = 'wasm-v2.4.2-patch24'
export const orcaRoot = '/3d-printing/' + orcaTag + '/'
export type Settings = {
  printer: 'x1c' | 'p1s'
  copies: number
  layerHeight: number
  infill: number
  supports: 'off' | 'tree' | 'normal'
}
export type SliceInput = { stl: Uint8Array; settings: Settings }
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
    copies: 1,
    layerHeight: printer === 'x1c' ? 0.2 : 0.24,
    infill: printer === 'x1c' ? 15 : 25,
    supports: 'off',
  }
}

export function printerModel(printer: Settings['printer']): Model {
  return printer === 'x1c' ? 'X1 Carbon' : 'P1S'
}

export type Position = { x: number; y: number }

// Both preview machines reserve the front left corner for the cutter.
// Keep transforms in millimetres and never rescale a design to make it fit.
export function arrange(
  size: number[],
  settings: Settings
): Position[] | Error {
  const [width, depth, height] = size
  const bed = buildSize(printerModel(settings.printer))
  const copies = settings.copies
  if (![1, 2, 3].includes(copies))
    return new Error('Choose one to three copies.')
  if (
    size.length !== 3 ||
    size.some((n) => !Number.isFinite(n) || n <= 0 || n > bed)
  ) {
    return new Error(
      'This solid exceeds the 256 mm build volume. Rotate or resize the design first.'
    )
  }
  if (height < 0.2 - 0.0001)
    return new Error('The part is thinner than the 0.20 mm first layer.')
  const margin = 3
  const gap = settings.supports === 'off' ? 10 : 18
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
      [18, 0],
      [0, 28],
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
            p.x - width / 2 >= 18 + margin || p.y - depth / 2 >= 28 + margin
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

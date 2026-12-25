import { isArray } from '@src/lib/utils'
// A right-handed frame. Each entry is the signed, one-based source axis
// for one printer axis. Quarter turns stay exact even after repeated edits.
export type Frame = readonly [number, number, number]
export type Placement = { frame: Frame; scale: number }
export const upright: Frame = [1, 2, 3]

export function quarterTurn([x, y, z]: Frame, axis: 'X' | 'Y' | 'Z'): Frame {
  if (axis === 'X') return [x, -z, y]
  if (axis === 'Y') return [z, y, -x]
  return [-y, x, z]
}

export function validPlacement({ frame, scale }: Placement) {
  if (!Number.isFinite(scale) || scale < 10 || scale > 300) return false
  if (!isArray(frame) || frame.length !== 3) return false
  const [x, y, z] = frame.map(Math.abs)
  if (
    ![1, 2, 3].every((axis) =>
      frame.some((v) => typeof v === 'number' && Math.abs(v) === axis)
    )
  )
    return false
  const parity = (y - x) * (z - x) * (z - y)
  return parity * Math.sign(frame[0] * frame[1] * frame[2]) === 2
}

export function printSize(size: number[], { frame, scale }: Placement) {
  return frame.map((axis) => (size[Math.abs(axis) - 1] * scale) / 100)
}

export function rotation({ frame }: Placement) {
  return frame.flatMap((axis) => row(axis))
}

function row(axis: number) {
  return [1, 2, 3].map((n) => (Math.abs(axis) === n ? Math.sign(axis) : 0))
}

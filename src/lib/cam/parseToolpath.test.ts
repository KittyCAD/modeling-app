import { parseCamToolpath } from '@src/lib/cam/parseToolpath'
import { expect, it } from 'vitest'

const top = { rotateX: 0, rotateY: 0 }

function preview(source: string, setup = top) {
  const result = parseCamToolpath(source, setup)
  if (result instanceof Error) throw result
  return result
}

it('uses modal endpoints without drawing a move from an unknown machine position', () => {
  const positions = preview(
    `G21 G90
    G0 Z5
    G0 X10 Y20
    G1 Z2 F100
    X15 (G2 X0 Y0)
    M2 ; end
    G1 X45`,
    top
  )
  expect(Array.from(positions)).toEqual([
    10, 20, 5, 10, 20, 2, 10, 20, 2, 15, 20, 2,
  ])
})

it('tessellates a clockwise helix and preserves the programmed endpoint', () => {
  const positions = preview('G0 X10 Y0 Z0\nG2 X0 Y-10 Z-2 I-10 J0', top)
  expect(positions.length).toBeGreaterThan(6)
  expect(Array.from(positions.slice(-3))).toEqual([0, -10, -2])
  for (let i = 0; i < positions.length; i += 3) {
    expect(Math.hypot(positions[i], positions[i + 1])).toBeCloseTo(10, 4)
    expect(positions[i + 1]).toBeLessThanOrEqual(0)
    expect(positions[i + 2]).toBeLessThanOrEqual(0)
  }
})

it('draws a full circle without endpoint words', () => {
  const positions = preview('G0 X5 Y0 Z2\nG3 I-5', top)
  expect(positions[4]).toBeGreaterThan(0)
  expect(Array.from(positions.slice(-3))).toEqual([5, 0, 2])
})

it('returns side and underside moves to the original STEP axes', () => {
  const source = 'G0 X1 Y2 Z3\nG1 X4 Y5 Z6'
  expect(Array.from(preview(source, { rotateX: -90, rotateY: 0 }))).toEqual([
    1, -3, 2, 4, -6, 5,
  ])
  expect(Array.from(preview(source, { rotateX: 0, rotateY: 90 }))).toEqual([
    -3, 2, 1, -6, 5, 4,
  ])
  expect(Array.from(preview(source, { rotateX: 180, rotateY: 0 }))).toEqual([
    1, -2, -3, 4, -5, -6,
  ])
})

it('previews the drilled span and returns to the selected retract plane', () => {
  const positions = preview(
    'G0 X2 Y3 Z5\nG98 G83 X2 Y3 Z-4 R1 Q1\nG99 G83 X6\nG80'
  )
  expect(Array.from(positions)).toEqual([
    2, 3, 5, 2, 3, 1, 2, 3, 1, 2, 3, -4, 2, 3, -4, 2, 3, 5, 2, 3, 5, 6, 3, 5, 6,
    3, 5, 6, 3, 1, 6, 3, 1, 6, 3, -4, 6, 3, -4, 6, 3, 1,
  ])
})

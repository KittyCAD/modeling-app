import { playerJump } from '@src/lib/playground/jump'
import { expect, it } from 'vitest'

it.each([30, 60, 144])('jumps and lands once at %i fps', (fps) => {
  const jump = playerJump()
  const standing = 1.64
  let y = standing
  let peak = y
  jump.start()
  for (let frame = 0; frame < fps; frame++) {
    if (frame === Math.floor(fps / 4)) jump.start()
    y = jump.step(y, standing, 1 / fps)
    peak = Math.max(peak, y)
    expect(y).toBeGreaterThanOrEqual(standing)
  }
  expect(peak - standing).toBeCloseTo(0.55, 2)
  expect(y).toBe(standing)
  expect(jump.velocity).toBeUndefined()
  jump.start()
  expect(jump.step(y, standing, 0.02)).toBeGreaterThan(standing)
})

it('restores an airborne player at the apex, lands on a raised floor and resets on travel', () => {
  const jump = playerJump()
  jump.restore(0)
  jump.start()
  let y = jump.step(2.19, 1.64, 0.02)
  expect(y).toBeLessThan(2.19)
  for (let i = 0; i < 20; i++) y = jump.step(y, 1.745, 0.02)
  expect(y).toBe(1.745)
  jump.start()
  jump.restore()
  expect(jump.step(1.64, 1.64, 0.02)).toBe(1.64)
})

it('leaves the elevated object view without stacking another jump on top', () => {
  const jump = playerJump()
  jump.start(2.18 - 1.64)
  expect(jump.step(2.18, 1.64, 0.03)).toBeLessThan(2.2)
})

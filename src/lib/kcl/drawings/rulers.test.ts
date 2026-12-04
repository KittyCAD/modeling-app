import { describe, expect, it } from 'vitest'
import { pixelsPerUnit, rulerTicks } from '@src/lib/kcl/drawings/rulers'

describe('drawing rulers', () => {
  it.each([
    { unit: 'mm', pixels: 96 / 25.4 },
    { unit: 'in', pixels: 96 },
  ] as const)(
    'keeps $unit coordinates aligned with the sheet while panning and zooming',
    ({ unit, pixels }) => {
      for (const scale of [0.1, 0.5, 1, 4]) {
        for (const origin of [-1300, 0, 147]) {
          const ticks = rulerTicks(800, origin, pixelsPerUnit(unit) * scale)
          for (const tick of ticks) {
            expect(tick.position).toBeGreaterThanOrEqual(-1e-8)
            expect(tick.position).toBeLessThanOrEqual(800 + 1e-8)
            expect(tick.position).toBeCloseTo(
              origin + tick.value * pixels * scale
            )
          }
          const major = ticks.filter((tick) => tick.major)
          expect(major.length).toBeGreaterThan(1)
          expect(major[1].position - major[0].position).toBeGreaterThanOrEqual(
            60 - 1e-8
          )
          expect(major[1].position - major[0].position).toBeLessThanOrEqual(
            150 + 1e-8
          )
        }
      }
    }
  )
})

import type { BaseUnit } from '@src/lib/settings/settingsTypes'
import { baseUnitToMm } from '@src/lib/utils'

export const RULER_SIZE = 24

/** Convert a physical unit to CSS pixels before the canvas transform is applied. */
export function pixelsPerUnit(unit: BaseUnit) {
  return (baseUnitToMm(unit) * 96) / 25.4
}

/** Visible ticks keep labels roughly 60 pixels apart at every zoom level. */
export function rulerTicks(
  length: number,
  origin: number,
  pixelsPerUnit: number
) {
  const target = 60 / pixelsPerUnit
  const magnitude = 10 ** Math.floor(Math.log10(target))
  const step =
    (target / magnitude <= 1
      ? 1
      : target / magnitude <= 2
        ? 2
        : target / magnitude <= 5
          ? 5
          : 10) * magnitude
  const minorStep = step / 5
  const first = Math.ceil(-origin / pixelsPerUnit / minorStep)
  const last = Math.floor((length - origin) / pixelsPerUnit / minorStep)
  return Array.from({ length: Math.max(0, last - first + 1) }, (_, index) => {
    const tick = first + index
    return {
      position: origin + tick * minorStep * pixelsPerUnit,
      value: Number((tick * minorStep).toPrecision(10)),
      major: tick % 5 === 0,
    }
  })
}

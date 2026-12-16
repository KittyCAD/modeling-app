import type { Coords2d } from '@src/lang/util'

// Compare if the distance between 2 points is within a threshold
export function vec2WithinDistance(
  a: Coords2d,
  b: Coords2d,
  threshold = 0.015625 // or 2^-6
) {
  const x = a[0] - b[0]
  const y = a[1] - b[1]
  const distanceSquared = x * x + y * y
  return distanceSquared < threshold * threshold
}

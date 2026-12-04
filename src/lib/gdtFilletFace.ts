import type { CircularFaceBoundary } from '@src/lib/gdtCircularFrame'

/** Measure the fillet profile from a circular seam or matching end arcs. */
export function getFilletProfileGeometry(boundaries: CircularFaceBoundary[]) {
  const arcs = boundaries.filter((boundary) => !boundary.closed)
  const seams = arcs.filter((arc) => arc.seam)
  const candidates = seams.length
    ? seams
    : arcs.filter(
        (arc) =>
          arcs.filter(
            (other) => Math.abs(other.radius - arc.radius) <= arc.radius * 1e-5
          ).length >= 2
      )
  const first = candidates[0]
  if (
    !first ||
    candidates.some(
      (arc) => Math.abs(arc.radius - first.radius) > first.radius * 1e-5
    )
  )
    return undefined
  return first
}

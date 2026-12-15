import type { PathSegment, Point3d } from '@kittycad/lib'
import type { ProfilePoint } from '@src/lib/openCascade/geometry'

type LegacyArc = Extract<
  PathSegment,
  { type: 'arc_to' | 'tangential_arc' | 'tangential_arc_to' }
>
const heading = (a: Point3d, b: Point3d) => Math.atan2(b.y - a.y, b.x - a.x)

// The tangent turns through twice the angle between the two chords of
// an arc. Using the intermediate point preserves the direction of major arcs.
function endHeading(start: Point3d, end: ProfilePoint) {
  if (end.controls) {
    // At the base circle the involute derivative vanishes, so the last
    // two poles can coincide. Use the first distinct incoming pole.
    const prev = end.controls.findLast((p) => p.x !== end.x || p.y !== end.y)
    return heading(prev ?? start, end)
  }
  const chord = heading(start, end)
  return end.via
    ? chord + heading(end.via, end) - heading(start, end.via)
    : chord
}

export function legacyArc(
  points: ProfilePoint[],
  arc: LegacyArc
): ProfilePoint | Error {
  const start = points.at(-1)!
  const offset = (p: Point3d) => ({ x: start.x + p.x, y: start.y + p.y, z: 0 })
  if (arc.type === 'arc_to') {
    if (arc.end.z || arc.interior.z) return new Error('Expected a planar arc')
    return {
      ...(arc.relative ? offset(arc.end) : arc.end),
      via: arc.relative ? offset(arc.interior) : arc.interior,
    }
  }
  const previous = points.at(-2)
  // Zoo starts along sketch +X when the arc is the first stroke.
  const tangent = previous ? endHeading(previous, start) : 0
  const x = Math.cos(tangent),
    y = Math.sin(tangent)
  let span: number, radius: number
  if (arc.type === 'tangential_arc') {
    span =
      arc.offset.value * (arc.offset.unit === 'degrees' ? Math.PI / 180 : 1)
    radius = Math.sign(span) * arc.radius
    if (!(arc.radius > 0) || !span || Math.abs(span) >= 2 * Math.PI)
      return new Error('Invalid tangent arc sweep')
  } else {
    // KCL sends a displacement even for endAbsolute. The center lies on the
    // start normal, equidistant from both endpoints.
    const d = arc.to
    const normal = x * d.y - y * d.x
    if (
      d.z ||
      Math.abs(normal) <= 1e-14 * Math.hypot(d.x, d.y) ||
      arc.angle_snap_increment?.value
    )
      return new Error('Invalid or unsupported tangent arc endpoint')
    radius = (d.x * d.x + d.y * d.y) / (2 * normal)
    span = 2 * Math.atan2(normal, x * d.x + y * d.y)
  }
  const point = (angle: number) => {
    const along = radius * Math.sin(angle)
    const across = 2 * radius * Math.sin(angle / 2) ** 2
    return {
      x: start.x + x * along - y * across,
      y: start.y + y * along + x * across,
      z: 0,
    }
  }
  return {
    ...(arc.type === 'tangential_arc_to' ? offset(arc.to) : point(span)),
    via: point(span / 2),
  }
}

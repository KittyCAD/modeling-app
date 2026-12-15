import type { PathSegment, Point3d } from '@kittycad/lib'
import type { ProfilePoint } from '@src/lib/openCascade/geometry'

// The derivative of a circular involute is r*t*(cos(t), sin(t)).
// Cubic Hermite spans preserve the endpoints and tangents of each flank.
export function involute(
  start: Point3d,
  s: Extract<PathSegment, { type: 'circular_involute' }>
): ProfilePoint | Error {
  const r = s.start_radius,
    outer = s.end_radius
  if (!(outer > r && r > 0))
    return new Error('An involute requires increasing positive radii')
  const theta = Math.sqrt((outer - r) * (outer + r)) / r
  const angle = s.angle.value * (s.angle.unit === 'degrees' ? Math.PI / 180 : 1)
  // Bound the cubic interpolation error by max(|p''''|) * step^4 / 384.
  const count = Math.ceil(
    theta * ((r * Math.hypot(theta, 3)) / (384 * 1e-5)) ** 0.25
  )
  if (!Number.isFinite(count) || count < 1 || count > 4096)
    return new Error('Involute exceeds the supported angular range')
  const step = theta / count
  const point = (i: number, handle = 0) => {
    const t = i * step,
      a = t + angle
    const x = r * ((1 + handle * t) * Math.cos(a) + t * Math.sin(a))
    const y = r * ((1 + handle * t) * Math.sin(a) - t * Math.cos(a))
    return { x, y: s.reverse ? -y : y, z: 0 }
  }
  const poles = [point(0)]
  for (let i = 0; i < count; i++)
    poles.push(point(i, step / 3), point(i + 1, -step / 3), point(i + 1))
  if (s.reverse) poles.reverse()
  const offset = (p: Point3d) => ({
    x: start.x + (p.x - poles[0].x),
    y: start.y + (p.y - poles[0].y),
    z: 0,
  })
  return { ...offset(poles.at(-1)!), controls: poles.slice(1, -1).map(offset) }
}

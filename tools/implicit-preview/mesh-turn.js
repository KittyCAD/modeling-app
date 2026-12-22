import { BufferGeometry, Float32BufferAttribute, Vector3 } from 'three'

const tau = 2 * Math.PI
const joinMm = 1e-5

function meridianSpan(curve, tolerance) {
  if (curve[0] === 'line') {
    const [, a, b] = curve
    const dr = b[0] - a[0]
    const dz = b[1] - a[1]
    const length = Math.hypot(dr, dz)
    if (length < joinMm) return null
    return [a, b].map(([r, z]) => [r, z, dz / length, -dr / length])
  }
  const [kind, [r, z], radius, start = 0, sweep = tau] = curve
  if ((kind !== 'circle' && kind !== 'arc') || radius <= 0 || !sweep)
    return null
  const end = start + sweep
  // Include the exact radial extremum when the arc passes the near side.
  const lo = Math.min(start, end)
  const hi = Math.max(start, end)
  const minimumPhase = Math.PI + tau * Math.ceil((lo - Math.PI) / tau)
  if (minimumPhase <= hi && r - radius <= joinMm) return null
  const step = 4 * Math.asin(Math.sqrt(Math.min(1, tolerance / (2 * radius))))
  const count = Math.max(2, Math.ceil(Math.abs(sweep) / step))
  if (count > 128) return null
  const sign = Math.sign(sweep)
  return Array.from({ length: count + 1 }, (_, i) => {
    const angle = start + (sweep * i) / count
    const c = Math.cos(angle)
    const s = Math.sin(angle)
    return [r + radius * c, z + radius * s, c * sign, s * sign]
  })
}

// Tessellate the solved meridian directly. The mesh stays independent of
// selection, which owns any CAD edges and face IDs for this body.
export function turnGeometry(turn, resolution) {
  const rings = Math.min(512, Math.max(24, Math.round(2 * resolution)))
  const tolerance = Math.max(0.02, 5 / resolution)
  const spans = turn.curves.map((curve) => meridianSpan(curve, tolerance))
  if (spans.some((span) => !span)) return null
  if (rings * spans.reduce((count, span) => count + span.length, 0) > 120_000) {
    return null
  }

  let twiceArea = 0
  for (const [i, span] of spans.entries()) {
    const [r, z] = span.at(-1)
    const next = spans[(i + 1) % spans.length][0]
    if (
      Math.hypot(r - next[0], z - next[1]) > joinMm ||
      span.some(([radius]) => radius <= joinMm)
    ) {
      return null
    }
    // Share the same endpoint between independently shaded surfaces.
    next[0] = r
    next[1] = z
  }
  for (const span of spans) {
    for (let j = 1; j < span.length; j++) {
      const [a, b] = span[j - 1]
      const [c, d] = span[j]
      twiceArea += a * d - c * b
    }
  }
  if (Math.abs(twiceArea) <= joinMm * joinMm) return null
  const sign = Math.sign(twiceArea)
  const origin = new Vector3(...turn.origin)
  const axis = new Vector3(...turn.axis)
  const seed = Math.abs(axis.x) < 0.8 ? new Vector3(1, 0, 0) : new Vector3(0, 1, 0)
  const radial = seed.cross(axis).normalize()
  const tangent = new Vector3().crossVectors(axis, radial)
  const dirs = Array.from({ length: rings }, (_, i) => {
    const angle = (tau * i) / rings
    return radial
      .clone()
      .multiplyScalar(Math.cos(angle))
      .addScaledVector(tangent, Math.sin(angle))
  })
  const positions = []
  const normals = []
  const indices = []
  const p = new Vector3()
  const n = new Vector3()
  for (const span of spans) {
    const base = positions.length / 3
    const width = span.length
    for (const dir of dirs) {
      for (const [r, z, nr, nz] of span) {
        p.copy(origin).addScaledVector(dir, r).addScaledVector(axis, z)
        n.copy(dir)
          .multiplyScalar(sign * nr)
          .addScaledVector(axis, sign * nz)
        positions.push(p.x / 1000, p.z / 1000, -p.y / 1000)
        normals.push(n.x, n.z, -n.y)
      }
    }
    for (let ring = 0; ring < rings; ring++) {
      for (let j = 0; j < width - 1; j++) {
        const a = base + ring * width + j
        const b = base + ((ring + 1) % rings) * width + j
        if (sign > 0) indices.push(a, b, a + 1, b, b + 1, a + 1)
        else indices.push(a, a + 1, b, b, a + 1, b + 1)
      }
    }
  }
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3))
  geometry.setAttribute('normal', new Float32BufferAttribute(normals, 3))
  geometry.setIndex(indices)
  return geometry
}

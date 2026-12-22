import { isArray, isRecord } from '@src/lib/utils'
import {
  BufferGeometry,
  InterleavedBuffer,
  InterleavedBufferAttribute,
  Matrix4,
  Mesh,
  Vector3,
} from 'three'

// glTF distances are metres. Only spend triangles where the chord misses
// the CAD surface by more than 0.002 mm.
const tolerance = 2e-6
const identity = new Matrix4()
type Triangle = [number, number, number]

function vector(value: unknown) {
  if (
    isArray(value) &&
    value.length === 3 &&
    value.every((n): n is number => typeof n === 'number' && Number.isFinite(n))
  )
    return new Vector3().fromArray(value)
}

type Surface = {
  // A shared point must lie on both faces, including an adjoining flat cut.
  normal: (p: Vector3) => Vector3 | undefined
  midpoint?: (p: Vector3, q: Vector3) => Vector3
}

// The loader currently types only planes. Validate the optional analytic
// surface data here before using it to evaluate new positions and normals.
function surface(
  data: unknown,
  start: Vector3,
  normal: Vector3
): Surface | undefined {
  if (!isRecord(data)) return
  if (data.type === 'plane') {
    const offset = normal.dot(start)
    return {
      normal: (p) =>
        Math.abs(normal.dot(p) - offset) <= tolerance ? normal : undefined,
    }
  }
  if (data.type !== 'cylinder' && data.type !== 'torus') return
  const g = data[data.type]
  if (!isRecord(g)) return
  const origin = vector(g.origin)
  const axis = vector(g.xAxis)
  const y = vector(g.yAxis)
  const radius = data.type === 'cylinder' ? g.radius : g.majorRadius
  const tube = data.type === 'cylinder' ? 0 : g.minorRadius
  if (
    !origin ||
    !axis ||
    !y ||
    typeof radius !== 'number' ||
    !Number.isFinite(radius) ||
    radius <= 0 ||
    typeof tube !== 'number' ||
    !(tube >= 0 && tube < radius) ||
    (data.type === 'torus' && !tube)
  )
    return
  axis.cross(y).normalize()
  if (!axis.lengthSq()) return

  // Express the point in the plane through the axis and its radial direction.
  const radial = (p: Vector3) => {
    const dir = p.clone().sub(origin)
    const h = dir.dot(axis)
    const r = dir.addScaledVector(axis, -h).length()
    return { dir: dir.normalize(), r, h }
  }
  const outward = (p: Vector3) => {
    const { dir, r, h } = radial(p)
    const distance = tube ? Math.hypot(r - radius, h) - tube : r - radius
    if (Math.abs(distance) > tolerance) return
    return tube
      ? dir
          .multiplyScalar(r - radius)
          .addScaledVector(axis, h)
          .normalize()
      : dir
  }
  const first = outward(start)
  if (!first) return
  const sign = first.dot(normal) < 0 ? -1 : 1
  return {
    normal: (p) => outward(p)?.multiplyScalar(sign),
    midpoint(p, q) {
      const a = radial(p)
      const b = radial(q)
      const dir = a.dir.add(b.dir).normalize()
      const h = a.h + b.h
      if (!tube)
        return origin
          .clone()
          .addScaledVector(dir, radius)
          .addScaledVector(axis, h / 2)
      // Bisect the fillet's profile angle separately from the sweep angle.
      const u = a.r + b.r - 2 * radius
      const scale = tube / Math.hypot(u, h)
      return origin
        .clone()
        .addScaledVector(dir, radius + scale * u)
        .addScaledVector(axis, scale * h)
    },
  }
}

function edge(a: number, b: number) {
  return a < b ? `${a}:${b}` : `${b}:${a}`
}

// Rotate the triangle to put a split edge first. Keep its winding for all
// three cases (one, two or three new vertices).
function split(t: Triangle, mids: Map<string, number>, out: Triangle[]) {
  const m = t.map((a, i) => mids.get(edge(a, t[(i + 1) % 3])))
  const [ab, bc, ca] = m
  if (ab !== undefined && bc !== undefined && ca !== undefined) {
    out.push([t[0], ab, ca], [t[1], bc, ab], [t[2], ca, bc], [ab, bc, ca])
    return
  }
  for (let i = 0; i < 3; i++) {
    const x = m[i]
    if (x === undefined || m[(i + 2) % 3] !== undefined) continue
    const a = t[i]
    const b = t[(i + 1) % 3]
    const c = t[(i + 2) % 3]
    const y = m[(i + 1) % 3]
    out.push([a, x, c])
    if (y === undefined) out.push([x, b, c])
    else out.push([x, b, y], [x, y, c])
    return
  }
  out.push(t)
}

/** Refine a whole solid together so adjacent faces, including planar caps,
 * share every new boundary vertex. Decline the solid if a seam disagrees. */
export function refineSolid(
  sources: Map<Mesh, unknown>,
  maxTriangles: number
): Mesh[] | undefined {
  const patches: (Surface & { mesh: Mesh; triangles: Triangle[] })[] = []
  const points: Vector3[] = []
  const ids = new Map<string, number>()
  function vertex(p: Vector3) {
    // Weld duplicated glTF vertices at 10 nm, retaining per-face normals.
    const key = p
      .toArray()
      .map((n) => Math.round(n * 1e8))
      .join(',')
    const id = ids.get(key)
    if (id !== undefined) return id
    ids.set(key, points.length)
    return points.push(p) - 1
  }

  let count = 0
  for (const [mesh, data] of sources) {
    const { position, normal } = mesh.geometry.attributes
    if (
      mesh.geometry.index ||
      !mesh.matrixWorld.equals(identity) ||
      !position?.count ||
      position.count % 3 ||
      normal?.count !== position.count
    )
      return
    count += position.count / 3
    if (count > maxTriangles) return
    const point = (i: number) => new Vector3().fromBufferAttribute(position, i)
    const patch = surface(
      data,
      point(0),
      new Vector3().fromBufferAttribute(normal, 0)
    )
    if (!patch) return
    const triangles: Triangle[] = []
    for (let i = 0; i < position.count; i += 3)
      triangles.push([
        vertex(point(i)),
        vertex(point(i + 1)),
        vertex(point(i + 2)),
      ])
    patches.push({ ...patch, mesh, triangles })
  }

  for (let round = 0; round < 3; round++) {
    const mids = new Map<string, number>()
    for (const { triangles, midpoint } of patches) {
      if (!midpoint) continue
      for (const t of triangles) {
        for (let i = 0; i < 3; i++) {
          const a = t[i]
          const b = t[(i + 1) % 3]
          const p = midpoint(points[a], points[b])
          if (
            p.distanceToSquared(points[a].clone().lerp(points[b], 0.5)) <=
            tolerance ** 2
          )
            continue
          const key = edge(a, b)
          const id = mids.get(key)
          if (id !== undefined) {
            if (p.distanceToSquared(points[id]) > 1e-14) return
          } else {
            if (count + mids.size >= maxTriangles) return
            mids.set(key, points.push(p) - 1)
          }
        }
      }
    }
    if (!mids.size) {
      if (!round) return
      break
    }
    count = 0
    for (const patch of patches) {
      const next: Triangle[] = []
      for (const t of patch.triangles) split(t, mids, next)
      count += next.length
      if (count > maxTriangles) return
      patch.triangles = next
    }
  }

  const faces: Mesh[] = []
  for (const { mesh, triangles, normal } of patches) {
    const data = new Float32Array(triangles.length * 18)
    let offset = 0
    for (const t of triangles) {
      const [a, b, c] = t.map((id) => points[id])
      const cross = b.clone().sub(a).cross(c.clone().sub(a))
      for (const id of t) {
        const p = points[id]
        const n = normal(p)
        if (!n || !(cross.dot(n) > 0)) return
        p.toArray(data, offset)
        n.toArray(data, offset + 3)
        offset += 6
      }
    }
    const geometry = new BufferGeometry()
    const buffer = new InterleavedBuffer(data, 6)
    geometry.setAttribute(
      'position',
      new InterleavedBufferAttribute(buffer, 3, 0)
    )
    geometry.setAttribute(
      'normal',
      new InterleavedBufferAttribute(buffer, 3, 3)
    )
    faces.push(new Mesh(geometry, mesh.material))
  }
  return faces
}

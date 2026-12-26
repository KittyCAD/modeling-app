import type { SolidMesh } from '@src/lib/kcl/scene/solidMeshes'

// Compare triangles along a straight insertion path. Project onto the plane
// normal to travel and clip the moving triangle to each fixed one. The
// difference between their depths is affine on the overlap, so it reaches
// its maximum at a vertex. Mere contact at the destination is allowed.
type Point = { x: number; y: number; z: number }
type Triangle = {
  a: Point
  b: Point
  c: Point
  area: number
  left: number
  right: number
  bottom: number
  top: number
  low: number
  high: number
}
type Result = 'clear' | 'overlap' | 'unknown'
const tolerance = 0.001
const turn = (a: Point, b: Point, p: Point) =>
  (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)

function project(part: SolidMesh, axis: number, sign: number) {
  const points = part.positions
  const out: Triangle[] = []
  const at = (i: number) => ({
    x: points[i + ((axis + 1) % 3)],
    y: points[i + ((axis + 2) % 3)],
    z: sign * points[i + axis],
  })
  for (let i = 0; i < points.length; i += 9) {
    const a = at(i),
      b = at(i + 3),
      c = at(i + 6)
    const area = turn(a, b, c)
    if (Math.abs(area) < 1e-10) {
      continue
    }
    out.push({
      a,
      b: area > 0 ? b : c,
      c: area > 0 ? c : b,
      area: Math.abs(area),
      left: Math.min(a.x, b.x, c.x),
      right: Math.max(a.x, b.x, c.x),
      bottom: Math.min(a.y, b.y, c.y),
      top: Math.max(a.y, b.y, c.y),
      low: Math.min(a.z, b.z, c.z),
      high: Math.max(a.z, b.z, c.z),
    })
  }
  return out
}

function clip(input: Point[], a: Point, b: Point) {
  const out: Point[] = []
  let p = input[input.length - 1]
  if (!p) {
    return out
  }
  let before = turn(a, b, p)
  for (const q of input) {
    const after = turn(a, b, q)
    if (before < 0 !== after < 0) {
      const t = before / (before - after)
      out.push({
        x: p.x + t * (q.x - p.x),
        y: p.y + t * (q.y - p.y),
        z: p.z + t * (q.z - p.z),
      })
    }
    if (after >= 0) {
      out.push(q)
    }
    before = after
    p = q
  }
  return out
}

function intersects(moving: Triangle, fixed: Triangle) {
  const { a, b, c, area } = fixed
  let polygon = clip([moving.a, moving.b, moving.c], a, b)
  polygon = clip(polygon, b, c)
  polygon = clip(polygon, c, a)
  let overlap = 0
  for (let i = 2; i < polygon.length; i++) {
    overlap += turn(polygon[0], polygon[i - 1], polygon[i])
  }
  if (overlap < 1e-8) {
    return false
  }
  return polygon.some((p) => {
    const z =
      a.z + ((b.z - a.z) * turn(c, a, p) + (c.z - a.z) * turn(a, b, p)) / area
    return z > p.z + tolerance
  })
}

type Window = Pick<Triangle, 'left' | 'right' | 'bottom' | 'top' | 'high'>
type Branch = Window &
  ({ triangles: Triangle[] } | { first: Branch; second: Branch })
function misses(p: Triangle, q: Window) {
  return (
    p.low + tolerance >= q.high ||
    p.left >= q.right ||
    p.right <= q.left ||
    p.top <= q.bottom ||
    p.bottom >= q.top
  )
}
// Index the projected faces. Large mating surfaces with small through-holes
// otherwise consume the entire budget before the insert reaches the hole.
function tree(triangles: Triangle[]): Branch {
  const limits: Window = {
    left: Infinity,
    right: -Infinity,
    bottom: Infinity,
    top: -Infinity,
    high: -Infinity,
  }
  for (const t of triangles) {
    limits.left = Math.min(limits.left, t.left)
    limits.right = Math.max(limits.right, t.right)
    limits.bottom = Math.min(limits.bottom, t.bottom)
    limits.top = Math.max(limits.top, t.top)
    limits.high = Math.max(limits.high, t.high)
  }
  if (triangles.length <= 10) {
    return { ...limits, triangles }
  }
  const axis = limits.right - limits.left > limits.top - limits.bottom
  triangles.sort((p, q) =>
    axis
      ? p.left + p.right - q.left - q.right
      : p.top + p.bottom - q.top - q.bottom
  )
  const half = Math.floor(triangles.length / 2)
  return {
    ...limits,
    first: tree(triangles.slice(0, half)),
    second: tree(triangles.slice(half)),
  }
}

// One cache per loaded assembly. Keep the UI responsive on large meshes by
// reporting the box test explicitly if the triangle budget is exhausted.
export function clearanceChecks() {
  const results = new Map<SolidMesh, Map<SolidMesh, Map<number, Result>>>()
  let remaining = 8_000_000
  function test(p: Triangle, node: Branch): Result {
    if (--remaining < 0) {
      return 'unknown'
    }
    if (misses(p, node)) {
      return 'clear'
    }
    if ('triangles' in node) {
      remaining -= node.triangles.length
      if (remaining < 0) {
        return 'unknown'
      }
      for (const q of node.triangles) {
        if (!misses(p, q) && intersects(p, q)) {
          return 'overlap'
        }
      }
      return 'clear'
    }
    const first = test(p, node.first)
    return first === 'clear' ? test(p, node.second) : first
  }
  function evaluate(
    moving: SolidMesh,
    fixed: SolidMesh,
    axis: number,
    sign: number
  ): Result {
    if (
      remaining <= 0 ||
      moving.positions.length % 9 !== 0 ||
      fixed.positions.length % 9 !== 0 ||
      moving.positions.length + fixed.positions.length >
        Math.min(540_000, remaining)
    ) {
      return 'unknown'
    }
    const from = project(moving, axis, sign)
    const to = project(fixed, axis, sign)
    if (!from.length || !to.length) {
      return 'unknown'
    }
    remaining -= moving.positions.length + fixed.positions.length
    const root = tree(to)
    for (const p of from) {
      const hit = test(p, root)
      if (hit !== 'clear') {
        return hit
      }
    }
    return 'clear'
  }
  return (
    moving: SolidMesh,
    fixed: SolidMesh,
    axis: number,
    sign: number
  ): Result => {
    const others =
      results.get(moving) ?? new Map<SolidMesh, Map<number, Result>>()
    results.set(moving, others)
    const directions = others.get(fixed) ?? new Map<number, Result>()
    others.set(fixed, directions)
    const key = sign * (axis + 1)
    const cached = directions.get(key)
    if (cached) {
      return cached
    }
    const result = evaluate(moving, fixed, axis, sign)
    directions.set(key, result)
    return result
  }
}
export type Clearance = ReturnType<typeof clearanceChecks>

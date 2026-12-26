import type { SolidMesh, SolidModel } from '@src/lib/kcl/scene/solidMeshes'
import {
  area,
  box,
  clean,
  type Loop,
  normalize,
  type Profile,
  signed,
  valid,
  type XY,
} from '@src/lib/laserNesting/geometry'
import { Vector3 } from 'three'

export interface Rejected {
  label: string
  reason: string
}
export interface Inventory {
  profiles: Profile[]
  rejected: Rejected[]
}

function candidateNormals(points: Float32Array) {
  const groups = new Map<string, { axis: Vector3; area: number }>()
  const p = new Vector3(),
    q = new Vector3(),
    r = new Vector3()
  for (let i = 0; i < points.length; i += 9) {
    p.fromArray(points, i)
    q.fromArray(points, i + 3).sub(p)
    r.fromArray(points, i + 6).sub(p)
    const n = q.cross(r),
      weight = n.length()
    if (weight < 1e-10) {
      continue
    }
    n.multiplyScalar(1 / weight)
    const abs = n.toArray().map(Math.abs)
    if (n.getComponent(abs.indexOf(Math.max(...abs))) < 0) {
      n.negate()
    }
    const key = n
      .toArray()
      .map((v) => Math.round(v * 1000))
      .join(',')
    const group = groups.get(key)
    if (group) {
      group.area += weight
      group.axis.addScaledVector(n, weight)
    } else {
      groups.set(key, { axis: n.clone().multiplyScalar(weight), area: weight })
    }
  }
  return [...groups.values()]
    .sort((a, b) => b.area - a.area)
    .slice(0, 8)
    .map((g) => g.axis.normalize())
}

// Keep the native orientation of horizontal stock and a consistent right-
// handed frame for oblique stock. All coordinates and tolerances are in mm.
function flatten(positions: Float32Array, n: Vector3, tol: number) {
  const seed =
    Math.abs(n.x) > 0.94 ? new Vector3(0, 1, 0) : new Vector3(1, 0, 0)
  const u = seed.addScaledVector(n, -seed.dot(n)).normalize()
  const v = n.clone().cross(u)
  const first = new Vector3().fromArray(positions)
  const p = new Vector3()
  const flat = new Float64Array(positions.length)
  let min = Infinity,
    max = -Infinity
  for (let i = 0; i < positions.length; i += 3) {
    p.fromArray(positions, i).sub(first)
    flat[i] = p.dot(u)
    flat[i + 1] = p.dot(v)
    flat[i + 2] = p.dot(n)
    min = Math.min(min, flat[i + 2])
    max = Math.max(max, flat[i + 2])
  }
  const thickness = max - min
  if (thickness < Math.max(0.01, 10 * tol)) {
    return
  }
  const top: number[] = [],
    base: number[] = []
  for (let i = 0; i < flat.length; i += 9) {
    const z0 = flat[i + 2],
      z1 = flat[i + 5],
      z2 = flat[i + 8]
    if (Math.min(z0, z1, z2) >= max - tol) {
      top.push(i)
    } else if (Math.max(z0, z1, z2) <= min + tol) {
      base.push(i)
    } else {
      // A vertical side projects to a segment. Tapers, countersinks, bosses
      // and bends have non-zero projected area away from both caps.
      const x = flat[i + 3] - flat[i],
        y = flat[i + 4] - flat[i + 1]
      const a = flat[i + 6] - flat[i],
        b = flat[i + 7] - flat[i + 1]
      if (
        Math.abs(x * b - y * a) >
        tol * Math.max(tol, Math.hypot(x, y), Math.hypot(a, b))
      ) {
        return
      }
    }
  }
  if (!top.length || !base.length) {
    return
  }
  return { flat, top, base, thickness }
}

function contours(flat: Float64Array, faces: number[], tol: number) {
  const vertices: XY[] = []
  const groups = new Map<string, number[]>()
  function vertex(i: number) {
    const x = flat[i],
      y = flat[i + 1]
    const a = Math.round(x / tol),
      b = Math.round(y / tol)
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const near = groups.get(`${a + dx},${b + dy}`)
        if (!near) {
          continue
        }
        for (const j of near) {
          if (Math.hypot(vertices[j][0] - x, vertices[j][1] - y) <= tol) {
            return j
          }
        }
      }
    }
    const key = `${a},${b}`
    const ids = groups.get(key) ?? []
    ids.push(vertices.length)
    groups.set(key, ids)
    return vertices.push([x, y]) - 1
  }
  const edges = new Map<string, [number, number, number]>()
  for (const i of faces) {
    const ids = [vertex(i), vertex(i + 3), vertex(i + 6)]
    if (new Set(ids).size < 3) {
      continue
    }
    for (let j = 0; j < 3; j++) {
      const a = ids[j],
        b = ids[(j + 1) % 3]
      const k = `${Math.min(a, b)}:${Math.max(a, b)}`
      const entry = edges.get(k)
      if (entry) {
        if (++entry[2] > 2) {
          return
        }
      } else {
        edges.set(k, [a, b, 1])
      }
    }
  }
  const links = new Map<number, number[]>()
  for (const [a, b, count] of edges.values()) {
    if (count !== 1) {
      continue
    }
    const from = links.get(a) ?? [],
      to = links.get(b) ?? []
    from.push(b)
    to.push(a)
    links.set(a, from)
    links.set(b, to)
  }
  if (
    !links.size ||
    links.size > 4096 ||
    [...links.values()].some((v) => v.length !== 2)
  ) {
    return
  }
  const loops: Loop[] = []
  while (links.size) {
    const start = links.keys().next().value
    if (start === undefined) {
      return
    }
    const ring: Loop = []
    let current = start,
      prev = -1
    do {
      const adjacent = links.get(current)
      if (!adjacent) {
        return
      }
      ring.push(vertices[current])
      links.delete(current)
      const next = adjacent[0] === prev ? adjacent[1] : adjacent[0]
      prev = current
      current = next
    } while (current !== start)
    const path = clean(ring)
    if (path.length < 3) {
      return
    }
    loops.push(path)
  }
  loops.sort((a, b) => Math.abs(signed(b)) - Math.abs(signed(a)))
  for (let i = 0; i < loops.length; i++) {
    if (signed(loops[i]) > 0 !== (i === 0)) {
      loops[i].reverse()
    }
  }
  return valid(loops) ? loops : undefined
}

function sameCaps(a: Loop[], b: Loop[], tol: number) {
  if (a.length !== b.length) {
    return false
  }
  const vertices = b.flat()
  if (vertices.length !== a.reduce((n, l) => n + l.length, 0)) {
    return false
  }
  // Compare every segment, including the positions of holes. Merely
  // comparing areas would also accept a constant-area skewed extrusion.
  const edges = b.flatMap((l) => l.map((p, i) => [p, l[(i + 1) % l.length]]))
  const close = (p: XY, q: XY) =>
    Math.abs(p[0] - q[0]) <= tol && Math.abs(p[1] - q[1]) <= tol
  for (const loop of a) {
    for (let i = 0; i < loop.length; i++) {
      const p = loop[i],
        q = loop[(i + 1) % loop.length]
      const at = edges.findIndex(([s, t]) => close(p, s) && close(q, t))
      if (at < 0) {
        return false
      }
      edges[at] = edges[edges.length - 1]
      edges.pop()
    }
  }
  return true
}

export function extract(part: SolidMesh): Profile | Error {
  const points = part.positions
  if (
    points.length % 9 ||
    points.length < 36 ||
    points.length > 9 * 80000 ||
    !points.every(Number.isFinite)
  ) {
    return new Error('Invalid or very dense mesh. Simplify the part and retry.')
  }
  const tol = Math.max(
    0.0001,
    ...part.min.map((v) => Math.abs(v) * 0.00000025),
    ...part.max.map((v) => Math.abs(v) * 0.00000025)
  )
  let chosen: Profile | undefined
  for (const n of candidateNormals(points)) {
    const result = flatten(points, n, tol)
    if (!result || (chosen && result.thickness >= chosen.thickness - tol)) {
      continue
    }
    const a = contours(result.flat, result.top, tol),
      b = contours(result.flat, result.base, tol)
    if (!a || !b || !sameCaps(a, b, 3 * tol)) {
      continue
    }
    const loops = normalize(a)
    const bounds = box(loops)
    const width = bounds.right,
      height = bounds.top
    if (result.thickness >= Math.min(width, height) - tol) {
      continue
    }
    chosen = {
      label: part.label,
      key: part.key,
      thickness: Number(result.thickness.toFixed(4)),
      width,
      height,
      loops,
      area: area(loops),
    }
  }
  return (
    chosen ??
    new Error(
      'Expected a flat, constant-thickness solid with matching faces. Unfold bends or remove tapers and pockets first.'
    )
  )
}
export function inventory(model: SolidModel): Inventory {
  const profiles: Profile[] = [],
    rejected: Rejected[] = []
  for (const part of model.parts) {
    const p = extract(part)
    if (p instanceof Error) {
      rejected.push({ label: part.label, reason: p.message })
    } else {
      profiles.push(p)
    }
  }
  return { profiles, rejected }
}

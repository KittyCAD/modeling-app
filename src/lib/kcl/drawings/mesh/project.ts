import type { Model } from '@src/lib/kcl/drawings/mesh/model'

export const directions = [
  'Front',
  'Top',
  'Right',
  'Isometric',
  'Back',
  'Bottom',
  'Left',
] as const
export type Direction = (typeof directions)[number]
export interface ViewSpec {
  direction: Direction
  cut: number | null
  shade: boolean
  angle: number
}
export interface Projection {
  width: number
  height: number
  depth: number
  visible: string
  hidden: string
  caps: string[]
  sectionEdges: string
  shade?: {
    width: number
    height: number
    pixels: Uint8ClampedArray<ArrayBuffer>
  }
}
interface Point {
  x: number
  y: number
  z: number
}
interface Edge {
  a: Point
  b: Point
  normal: Point
  feature: boolean
}
interface Face {
  a: Point
  b: Point
  c: Point
  u: number
  v: number
  s: number
  t: number
  left: number
  right: number
  top: number
  bottom: number
  light: number
}
const axes: Record<Direction, number[]> = {
  Front: [1, 0, 0, 0, -1, 0, 0, 0, 1],
  Back: [-1, 0, 0, 0, -1, 0, 0, 0, -1],
  Top: [1, 0, 0, 0, 0, 1, 0, 1, 0],
  Bottom: [1, 0, 0, 0, 0, -1, 0, -1, 0],
  Right: [0, 0, -1, 0, -1, 0, 1, 0, 0],
  Left: [0, 0, 1, 0, -1, 0, -1, 0, 0],
  Isometric: [
    Math.SQRT1_2,
    0,
    -Math.SQRT1_2,
    1 / Math.sqrt(6),
    -2 / Math.sqrt(6),
    1 / Math.sqrt(6),
    1 / Math.sqrt(3),
    1 / Math.sqrt(3),
    1 / Math.sqrt(3),
  ],
}
function interpolate(a: Point, b: Point, t: number) {
  return {
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
    z: a.z + (b.z - a.z) * t,
  }
}
function intersect(a: Point, b: Point, depth: number) {
  return interpolate(a, b, (depth - a.z) / (b.z - a.z))
}
function format(p: Point) {
  return Number(p.x.toPrecision(7)) + ' ' + Number(p.y.toPrecision(7))
}
function segment(a: Point, b: Point) {
  return 'M' + format(a) + 'L' + format(b)
}
function normalOf(a: Point, b: Point, c: Point) {
  const x = b.x - a.x,
    y = b.y - a.y,
    z = b.z - a.z
  const u = c.x - a.x,
    v = c.y - a.y,
    w = c.z - a.z
  const nx = y * w - z * v,
    ny = z * u - x * w,
    nz = x * v - y * u
  const length = Math.hypot(nx, ny, nz)
  if (!length) return
  return { x: nx / length, y: ny / length, z: nz / length }
}
function face(a: Point, b: Point, c: Point, n: Point): Face {
  const k = 1 / ((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x))
  return {
    a,
    b,
    c,
    u: (c.y - a.y) * k,
    v: (a.x - c.x) * k,
    s: (a.y - b.y) * k,
    t: (b.x - a.x) * k,
    left: Math.min(a.x, b.x, c.x),
    right: Math.max(a.x, b.x, c.x),
    top: Math.min(a.y, b.y, c.y),
    bottom: Math.max(a.y, b.y, c.y),
    light: Math.min(
      1,
      Math.max(0, (-n.x * 0.48 - n.y * 0.76 + n.z * 0.45) * Math.sign(n.z))
    ),
  }
}

// A projected segment enters a triangle's shadow where its three barycentric
// coordinates and the difference in depth are all positive. Each is affine in t.
function shadow(
  a: Point,
  b: Point,
  f: Face,
  cut: number,
  eps: number,
  intervals: number[][]
) {
  const u0 = (a.x - f.a.x) * f.u + (a.y - f.a.y) * f.v
  const u1 = (b.x - f.a.x) * f.u + (b.y - f.a.y) * f.v
  const v0 = (a.x - f.a.x) * f.s + (a.y - f.a.y) * f.t
  const v1 = (b.x - f.a.x) * f.s + (b.y - f.a.y) * f.t
  const z0 = f.a.z + u0 * (f.b.z - f.a.z) + v0 * (f.c.z - f.a.z)
  const z1 = f.a.z + u1 * (f.b.z - f.a.z) + v1 * (f.c.z - f.a.z)
  let lo = 0,
    hi = 1
  function clip(start: number, end: number) {
    if (start < 0 && end < 0) return false
    if (start < 0) lo = Math.max(lo, start / (start - end))
    else if (end < 0) hi = Math.min(hi, start / (start - end))
    return lo < hi
  }
  if (
    clip(u0 + 1e-8, u1 + 1e-8) &&
    clip(v0 + 1e-8, v1 + 1e-8) &&
    clip(1 - u0 - v0 + 1e-8, 1 - u1 - v1 + 1e-8) &&
    clip(z0 - a.z - eps, z1 - b.z - eps) &&
    clip(cut - z0, cut - z1)
  )
    intervals.push([lo, hi])
}

// Trace closed cut loops per solid. Even-odd filling leaves bores open.
function sectionLoops(pairs: Point[][], eps: number) {
  const nodes = new Map<string, number[]>()
  const id = (p: Point) => Math.round(p.x / eps) + ',' + Math.round(p.y / eps)
  pairs.forEach((pair, i) => {
    for (const p of pair) {
      const key = id(p)
      const list = nodes.get(key)
      if (list) list.push(i)
      else nodes.set(key, [i])
    }
  })
  const used = new Set<number>()
  let path = ''
  for (let i = 0; i < pairs.length; i++) {
    if (used.has(i)) continue
    used.add(i)
    const [a, b] = pairs[i]
    let d = segment(a, b)
    const first = id(a)
    let current = id(b)
    while (first !== current) {
      const j = nodes.get(current)?.find((k) => !used.has(k))
      if (j === undefined) break
      used.add(j)
      const [p, q] = pairs[j]
      const next = id(p) === current ? q : p
      d += 'L' + format(next)
      current = id(next)
    }
    if (first === current) path += d + 'Z'
  }
  return path
}

function shadeFaces(faces: Face[], w: number, h: number, cut: number) {
  const px = 1100 / Math.max(w, h)
  const width = Math.max(1, Math.ceil(w * px)),
    height = Math.max(1, Math.ceil(h * px))
  const depth = new Float64Array(width * height).fill(-Infinity)
  const pixels = new Uint8ClampedArray(width * height * 4)
  for (const f of faces) {
    const x0 = Math.max(0, Math.floor((f.left + w / 2) * px)),
      x1 = Math.min(width, Math.ceil((f.right + w / 2) * px))
    const y0 = Math.max(0, Math.floor((f.top + h / 2) * px)),
      y1 = Math.min(height, Math.ceil((f.bottom + h / 2) * px))
    for (let y = y0; y < y1; y++) {
      const dy = (y + 0.5) / px - h / 2 - f.a.y
      for (let x = x0; x < x1; x++) {
        const dx = (x + 0.5) / px - w / 2 - f.a.x
        const u = dx * f.u + dy * f.v,
          v = dx * f.s + dy * f.t
        if (u < 0 || v < 0 || u + v > 1) continue
        const z = f.a.z + u * (f.b.z - f.a.z) + v * (f.c.z - f.a.z)
        const idx = y * width + x
        if (z > cut || z <= depth[idx]) continue
        depth[idx] = z
        pixels[4 * idx] = 155 + 86 * f.light
        pixels[4 * idx + 1] = 172 + 74 * f.light
        pixels[4 * idx + 2] = 190 + 60 * f.light
        pixels[4 * idx + 3] = 255
      }
    }
  }
  return { width, height, pixels }
}

export function project(model: Model, spec: ViewSpec): Projection {
  const m = axes[spec.direction]
  const eps = model.span * 1e-7
  let x0 = Infinity,
    x1 = -Infinity,
    y0 = Infinity,
    y1 = -Infinity,
    z0 = Infinity,
    z1 = -Infinity
  const parts = model.parts.map(({ points, indices }) => {
    const vertices: Point[] = []
    const unique = new Map<string, number>()
    const ids = new Uint32Array(points.length / 3)
    for (let i = 0; i < points.length; i += 3) {
      const x = points[i],
        y = points[i + 1],
        z = points[i + 2]
      const key =
        Math.round(x / eps) +
        ',' +
        Math.round(y / eps) +
        ',' +
        Math.round(z / eps)
      const existing = unique.get(key)
      if (existing !== undefined) {
        ids[i / 3] = existing
        continue
      }
      const p = {
        x: m[0] * x + m[1] * y + m[2] * z,
        y: m[3] * x + m[4] * y + m[5] * z,
        z: m[6] * x + m[7] * y + m[8] * z,
      }
      x0 = Math.min(x0, p.x)
      x1 = Math.max(x1, p.x)
      y0 = Math.min(y0, p.y)
      y1 = Math.max(y1, p.y)
      z0 = Math.min(z0, p.z)
      z1 = Math.max(z1, p.z)
      ids[i / 3] = vertices.length
      unique.set(key, vertices.length)
      vertices.push(p)
    }
    return { vertices, indices, ids }
  })
  const width = x1 - x0,
    height = y1 - y0,
    depth = z1 - z0
  const cut =
    spec.cut === null ? Infinity : z0 + (depth * spec.cut) / 100 + eps * 0.23
  const cos = Math.cos((Math.PI * spec.angle) / 180)
  const faces: Face[] = [],
    candidates: Edge[] = [],
    caps: string[] = []
  let sectionEdges = ''
  for (const { vertices, indices, ids } of parts) {
    for (const p of vertices) {
      p.x -= (x0 + x1) / 2
      p.y -= (y0 + y1) / 2
    }
    const edges = new Map<number, Edge>()
    const slices: Point[][] = []
    function visit(i: number, j: number, n: Point) {
      const key = Math.min(i, j) * vertices.length + Math.max(i, j)
      const old = edges.get(key)
      if (!old)
        edges.set(key, {
          a: vertices[i],
          b: vertices[j],
          normal: n,
          feature: true,
        })
      else {
        const v = old.normal
        // Screen Y is down, so a front-facing normal has a negative Z.
        old.feature =
          v.x * n.x + v.y * n.y + v.z * n.z < cos || v.z < -1e-9 !== n.z < -1e-9
      }
    }
    for (let k = 0; k < indices.length; k += 3) {
      const i = ids[indices[k]],
        j = ids[indices[k + 1]],
        l = ids[indices[k + 2]]
      const a = vertices[i],
        b = vertices[j],
        c = vertices[l]
      const n = normalOf(a, b, c)
      if (!n) continue
      visit(i, j, n)
      visit(j, l, n)
      visit(l, i, n)
      if (Math.min(a.z, b.z, c.z) > cut) continue
      if (Math.abs(n.z) > 1e-9) faces.push(face(a, b, c, n))
      if (Math.max(a.z, b.z, c.z) > cut) {
        const pair = []
        if (a.z > cut !== b.z > cut) pair.push(intersect(a, b, cut))
        if (a.z > cut !== c.z > cut) pair.push(intersect(a, c, cut))
        if (b.z > cut !== c.z > cut) pair.push(intersect(b, c, cut))
        if (pair.length === 2) {
          slices.push(pair)
          sectionEdges += segment(pair[0], pair[1])
        }
      }
    }
    if (slices.length) {
      const loops = sectionLoops(slices, eps)
      if (loops) caps.push(loops)
    }
    for (const e of edges.values()) if (e.feature) candidates.push(e)
  }

  const n = Math.max(4, Math.min(112, Math.floor(Math.sqrt(faces.length / 6))))
  const cell = (value: number, size: number) =>
    Math.min(
      n - 1,
      Math.max(0, Math.floor(n * (value / Math.max(eps, size) + 0.5)))
    )
  const grid = Array.from({ length: n * n }, (): Face[] => [])
  function cells(
    left: number,
    right: number,
    top: number,
    bottom: number,
    fn: (bucket: Face[]) => void
  ) {
    const x1 = cell(right, width),
      y1 = cell(bottom, height)
    for (let y = cell(top, height); y <= y1; y++)
      for (let x = cell(left, width); x <= x1; x++) fn(grid[y * n + x])
  }
  for (const f of faces)
    cells(f.left, f.right, f.top, f.bottom, (bucket) => bucket.push(f))
  let visible = '',
    hidden = ''
  for (const e of candidates) {
    if (e.a.z > cut && e.b.z > cut) continue
    const a = e.a.z > cut ? intersect(e.a, e.b, cut) : e.a
    const b = e.b.z > cut ? intersect(e.b, e.a, cut) : e.b
    const length = Math.hypot(a.x - b.x, a.y - b.y)
    if (length < eps) continue
    const left = Math.min(a.x, b.x),
      right = Math.max(a.x, b.x),
      top = Math.min(a.y, b.y),
      bottom = Math.max(a.y, b.y)
    const visited = new Set<Face>()
    const hiddenIntervals: number[][] = []
    cells(left, right, top, bottom, (bucket) => {
      for (const f of bucket) {
        if (
          f.left > right ||
          f.right < left ||
          f.top > bottom ||
          f.bottom < top ||
          visited.has(f)
        )
          continue
        visited.add(f)
        shadow(a, b, f, cut, eps, hiddenIntervals)
      }
    })
    hiddenIntervals.sort((i, j) => i[0] - j[0])
    let t = 0,
      start = -1
    const gap = eps / length
    for (const [lo, hi] of hiddenIntervals) {
      if (lo > t + gap) {
        if (start >= 0)
          hidden += segment(interpolate(a, b, start), interpolate(a, b, t))
        visible += segment(interpolate(a, b, t), interpolate(a, b, lo))
        start = lo
      }
      if (start < 0) start = lo
      t = Math.max(t, hi)
    }
    if (start >= 0)
      hidden += segment(interpolate(a, b, start), interpolate(a, b, t))
    if (1 - t > gap) visible += segment(interpolate(a, b, t), b)
  }
  return {
    width,
    height,
    depth,
    visible,
    hidden,
    caps,
    sectionEdges,
    shade: spec.shade ? shadeFaces(faces, width, height, cut) : undefined,
  }
}

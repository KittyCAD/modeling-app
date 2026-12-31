import * as T from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { weather } from './rangerShape'

const { sin, cos, abs, exp, min, max, sqrt } = Math
const tau = Math.PI * 2
const fade = (x: number, width: number) => exp(-((x / width) ** 2))
const ramp = T.MathUtils.smoothstep
const linen = 0xf5dfb5,
  thread = 0xffeabe,
  russet = 0x72432e
const brass = 0xe1a853,
  green = 0x304e41,
  olive = 0x797d4c
type Pattern = (u: number, v: number) => number[]

// Lay out flat patterns in millimetres. Project them onto the finished rest
// surface, interpolating its bone weights where each stitch lands.
export function details(mesh: T.SkinnedMesh) {
  const base = mesh.geometry,
    idx = base.index!.array
  const { position, skinIndex, skinWeight } = base.attributes
  const xyz: number[] = [],
    colors: number[] = [],
    bones: number[] = [],
    weights: number[] = [],
    tris: number[] = []
  function cut(origin: number[], right: number[], up: number[], w: number, h: number) {
    const x = new T.Vector3(...right).normalize(),
      y = new T.Vector3(...up).normalize()
    const z = new T.Vector3().crossVectors(x, y)
    const toWorld = new T.Matrix4().makeBasis(x, y, z).setPosition(new T.Vector3(...origin))
    const local = toWorld.clone().invert()
    const projected = new Float32Array(position.count * 3)
    const point = new T.Vector3()
    for (let i = 0; i < position.count; i++) {
      point.fromBufferAttribute(position, i).multiplyScalar(1000).applyMatrix4(local)
      point.toArray(projected, i * 3)
    }
    const bin = (u: number, v: number) => Math.floor(u / 20) + Math.floor(v / 20) * 1000
    const cells = new Map<number, number[]>()
    for (let j = 0; j < idx.length; j += 3) {
      const a = idx[j] * 3,
        b = idx[j + 1] * 3,
        c = idx[j + 2] * 3,
        p = projected
      const x0 = min(p[a], p[b], p[c]),
        x1 = max(p[a], p[b], p[c])
      if (x0 > w || x1 < -w) continue
      const y0 = min(p[a + 1], p[b + 1], p[c + 1]),
        y1 = max(p[a + 1], p[b + 1], p[c + 1])
      if (
        y0 > h ||
        y1 < -h ||
        min(p[a + 2], p[b + 2], p[c + 2]) > 125 ||
        max(p[a + 2], p[b + 2], p[c + 2]) < -125
      )
        continue
      for (let k = bin(x0, y0); k <= bin(x0, y1); k += 1000)
        for (let m = 0; m <= Math.floor(x1 / 20) - Math.floor(x0 / 20); m++) {
          if (!cells.has(k + m)) cells.set(k + m, [])
          cells.get(k + m)!.push(j)
        }
    }
    function stitch(u: number, v: number, depth: number) {
      let best = -Infinity,
        face = -1,
        wb = 0,
        wc = 0
      const p = projected
      for (const j of cells.get(bin(u, v)) ?? []) {
        const a = idx[j] * 3,
          b = idx[j + 1] * 3,
          c = idx[j + 2] * 3
        const dx = u - p[a],
          dy = v - p[a + 1],
          bx = p[b] - p[a],
          by = p[b + 1] - p[a + 1]
        const cx = p[c] - p[a],
          cy = p[c + 1] - p[a + 1],
          area = bx * cy - by * cx
        if (abs(area) < 0.0001) continue
        const B = (dx * cy - dy * cx) / area,
          C = (dy * bx - dx * by) / area,
          A = 1 - B - C
        if (min(A, B, C) < -0.00001) continue
        const d = A * p[a + 2] + B * p[b + 2] + C * p[c + 2]
        if (d > best) {
          best = d
          face = j
          wb = B
          wc = C
        }
      }
      if (face < 0) throw Error('Pattern off the cloth ' + [u, v, ...origin].join(','))
      const mix = new Map<number, number>()
      for (let i = 0; i < 3; i++) {
        const k = idx[face + i] * 4
        const amount = [1 - wb - wc, wb, wc][i]
        for (let m = k; m < k + 4; m++) {
          const bone = skinIndex.array[m],
            weight = skinWeight.array[m] * amount
          if (weight > 0) mix.set(bone, (mix.get(bone) ?? 0) + weight)
        }
      }
      const sorted = Array.from(mix)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 4)
      const total = sorted.reduce((sum, b) => sum + b[1], 0)
      for (let i = 0; i < 4; i++) {
        bones.push(sorted[i]?.[0] ?? 0)
        weights.push((sorted[i]?.[1] ?? 0) / total)
      }
      point
        .set(u, v, best + depth)
        .applyMatrix4(toWorld)
        .multiplyScalar(0.001)
      xyz.push(point.x, point.y, point.z)
    }
    function grid(color: number, n: number, m: number, pattern: Pattern) {
      let k = xyz.length / 3
      const c = new T.Color(color)
      for (let j = 0; j <= m; j++)
        for (let i = 0; i <= n; i++, k++) {
          const [x, y, d, l = 1] = pattern(i / n, j / m)
          stitch(x, y, d)
          colors.push(c.r * l, c.g * l, c.b * l)
          if (i < n && j < m) tris.push(k, k + 1, k + n + 1, k + 1, k + n + 2, k + n + 1)
        }
    }
    function disk(color: number, u: number, v: number, d: number, rx: number, ry = rx, raise = 1.2) {
      grid(color, rx > 18 ? 32 : 14, rx > 18 ? 7 : 3, (a, f) => {
        const r = 1 - 0.999 * f
        return [
          u + rx * r * cos(tau * a),
          v + ry * r * sin(tau * a),
          d + raise * sqrt(1 - r * r),
          0.78 + 0.29 * ramp(f, 0, 0.46),
        ]
      })
    }
    function piping(
      color: number,
      fn: Pattern,
      axis: 'x' | 'y',
      at: number,
      width: number,
      height: number,
      n = 20
    ) {
      grid(color, axis === 'x' ? 1 : n, axis === 'x' ? n : 1, (u, v) => {
        const [x, y, d] = axis === 'x' ? fn(at + (u - 0.5) * width, v) : fn(u, at + (v - 0.5) * width)
        return [x, y, d + height]
      })
    }
    return { grid, disk, piping }
  }

  const front = cut([0, 1160, 130], [1, 0, 0], [0, 1, 0], 165, 310)
  const band = (u: number, v: number) => {
    const x = (u - 0.5) * 25,
      y = -135 + 318 * v,
      t = sin(v * 13)
    return [
      x + 1.4 * t,
      y,
      1.7 + 1.7 * sin(Math.PI * u),
      0.95 - 0.32 * fade(u - 0.04, 0.065) - 0.16 * fade(u - 0.96, 0.06),
    ]
  }
  front.grid(0xe6cda5, 8, 51, band)
  for (const x of [0.13, 0.88]) front.piping(thread, band, 'x', x, 0.034, 0.45, 52)
  for (const y of [-99, -43, 13, 69, 125]) {
    const x = 1.4 * sin(((y + 135) / 318) * 13)
    front.disk(russet, x, y, 3.5, 5.1, 5.1, 2.1)
    front.disk(0xb17a48, x, y, 5.6, 2.75, 2.75, 0.25)
  }
  for (const s of [-1, 1]) {
    const pocket = (u: number, v: number) => {
      const a = 2 * u - 1
      const x = s * 76 + a * (38 + 2 * v - 4 * (1 - v) ** 9)
      const y = 44 + 72 * v + 5 * abs(a) ** 3 * (1 - v) + s * a * 1.2
      const fold = 2.1 * fade(a, 0.22) - 1.6 * fade(abs(a) - 0.245, 0.09)
      const fullness =
        (3 + fold + 1.1 * sin(6 * v + a)) * (1 - a ** 8) * ramp(v, 0, 0.12) * ramp(1 - v, 0, 0.24)
      return [
        x,
        y,
        1.7 + fullness,
        0.96 - 0.19 * a ** 8 - 0.1 * (1 - v) ** 8 - 0.23 * fade(v - 0.68, 0.09) + 0.05 * fold,
      ]
    }
    front.grid(0xe4cda5, 18, 15, pocket)
    for (const x of [0.06, 0.94]) front.piping(thread, pocket, 'x', x, 0.014, 0.64, 15)
    front.piping(thread, pocket, 'y', 0.07, 0.017, 0.5, 18)
    const flap = (u: number, v: number) => {
      const a = 2 * u - 1
      const y = 88 + 36 * v + (1 - v) * (10 * abs(a) + 1.5 * a ** 8)
      const f = 1 - 0.56 * v ** 5 - 0.62 * a ** 10
      return [
        s * 76 + a * (41 - 2 * (1 - v) ** 6),
        y + s * a,
        2 + (5 + 3 * f) * (1 - v ** 4),
        0.99 + 0.04 * sin(a * 5) - 0.18 * (1 - v) ** 6 - 0.13 * a ** 8,
      ]
    }
    front.grid(linen, 18, 7, flap)
    front.piping(0xab8359, flap, 'y', 0.017, 0.04, 0.65, 18)
    front.piping(thread, flap, 'y', 0.13, 0.031, 0.65, 18)
    front.disk(russet, s * 76, 101, 10.3, 4.8, 4.8, 2)
    front.disk(brass, s * 76, 101, 12.24, 2.1, 2.1, 0.45)
    // Angled hip opening, with a raised stitched facing.
    const entry = (u: number, v: number) => [
      s * (89 + 49 * v) + (u - 0.5) * 12,
      -194 - 87 * v,
      2 + 2 * sin(u * Math.PI),
      0.84 + 0.15 * sin(u * Math.PI),
    ]
    front.grid(0x636338, 5, 22, entry)
    front.piping(0xada775, entry, 'x', 0.24, 0.095, 0.72)
    front.disk(brass, s * 94, -202, 4.3, 3.5)
  }
  front.grid(green, 14, 4, (u, v) => [-110 + 67 * u, 134 + 18 * v, 3.3, 0.88 + 0.12 * sin(v * Math.PI)])
  for (let i = 0; i < 3; i++)
    front.grid(0xffedba, 2, 2, (u, v) => [-104 + 10 * i + 6 * u, 139 + 8 * v, 4.6])
  front.grid(brass, 4, 2, (u, v) => [-69 + 19 * u, 141 + 3 * v, 4.7])
  // Fly and double-needle topstitching below the belt.
  const fly = (u: number, v: number) => [4 + 19 * (1 - (1 - v) ** 3) + u * 1.35, -302 + 120 * v, 2.2]
  front.grid(0x565933, 1, 28, fly)
  front.grid(0x979461, 1, 28, (u, v) => {
    const [x, y, d] = fly(u, v)
    return [x + 3, y, d]
  })
  front.grid(0x555832, 2, 28, (u, v) => [-1 + 3 * u, -298 + 114 * v, 1.8])
  for (const s of [-1, 1]) {
    const leg = cut([s * 201, 638, 78], [0.31, 0, -s * 0.951], [0, 1, 0], 80, 100)
    const cargo = (u: number, v: number) => {
      const a = u * 2 - 1
      const x = a * (62 - 7 * (1 - v) ** 7) + 2 * s * (v - 0.5)
      const y = -71 + 120 * v + 9 * a ** 8 * (1 - v) + 1.7 * sin(4 * a + 3 * v) + 4 * a * s
      const pleat = 2.7 * fade(a, 0.19) - 2.1 * fade(abs(a) - 0.23, 0.065)
      const puff =
        (10 + 1.7 * sin(5 * a + 6 * v) + pleat) * (1 - a ** 10) * ramp(v, 0, 0.07) * ramp(1 - v, 0, 0.16)
      return [
        x,
        y,
        2 + puff,
        0.95 + 0.053 * pleat - 0.2 * a ** 10 - 0.16 * (1 - v) ** 9 - 0.23 * fade(v - 0.73, 0.08),
      ]
    }
    leg.grid(olive, 28, 22, cargo)
    for (const x of [0.055, 0.945]) leg.piping(0xb3aa78, cargo, 'x', x, 0.008, 0.85, 22)
    leg.piping(0xb3aa78, cargo, 'y', 0.056, 0.009, 0.85, 28)
    const flap = (u: number, v: number) => {
      const a = 2 * u - 1
      return [
        a * (63 - 4 * (1 - v) ** 4),
        22 + 47 * v + 9 * a ** 4 * (1 - v) + 3.5 * a * s,
        2.4 + (14.5 + 1.1 * cos(6 * a + v)) * (1 - v ** 4) * (1 - 0.72 * a ** 10),
        0.92 + 0.055 * cos(6 * a) - 0.25 * (1 - v) ** 8 - 0.17 * a ** 8,
      ]
    }
    leg.grid(0x858653, 24, 9, flap)
    leg.piping(0x504f34, flap, 'y', 0.012, 0.045, 0.54, 24)
    leg.piping(0xcdbe83, flap, 'y', 0.14, 0.028, 0.58, 24)
    for (const t of [0.22, 0.78]) {
      const [x, y, d] = flap(t, 0.38)
      leg.disk(russet, x, y, d + 0.5, 6, 6, 2.1)
      leg.disk(brass, x, y, d + 2.5, 3.6, 3.6, 1.5)
    }
    // Embroidered mountain patch follows the sleeve instead of a rigid button.
    const sleeve = cut([s * 222, 1287, 23], [0, 0, -s], [-s * 0.675, 0.738, 0], 42, 44)
    sleeve.disk(0xc99751, 0, 0, 1.7, 33, 36, 1.3)
    sleeve.disk(green, 0, 0, 3.5, 30, 33, 1)
    sleeve.grid(0xffd998, 16, 4, (u, v) => [(u - 0.5) * 41, -9 + (1 - abs(2 * u - 1)) * 25 * v, 5.7])
    sleeve.grid(green, 10, 3, (u, v) => [(u - 0.5) * 27, -9.5 + (1 - abs(2 * u - 1)) * 16 * v, 6.6])
    sleeve.disk(0xffbc56, -13, 13, 6.9, 5, 5, 0.35)
    sleeve.grid(0xe1bf78, 6, 1, (u, v) => [(u - 0.5) * 29, -15 + 2 * v, 5.6])
  }
  const trim = new T.BufferGeometry()
  trim.setAttribute('position', new T.Float32BufferAttribute(xyz, 3))
  trim.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
  trim.setAttribute('skinIndex', new T.Uint16BufferAttribute(bones, 4))
  trim.setAttribute('skinWeight', new T.Float32BufferAttribute(weights, 4))
  trim.setIndex(tris)
  trim.computeVertexNormals()
  weather(trim, mesh.material as T.MeshStandardMaterial, 1000)
  const merged = mergeGeometries([base, trim])
  if (!merged) throw Error('Ranger garment and trim attributes must match')
  mesh.geometry = merged
  base.dispose()
  trim.dispose()
}

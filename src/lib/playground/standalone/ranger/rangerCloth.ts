import type { Human } from '@src/lib/playground/standalone/humanoid'
import * as T from 'three'
import { weather } from '@src/lib/playground/standalone/ranger/rangerShape'

// Refine the rest mesh once. Joining UV cuts before splitting long edges keeps
// folds continuous. The original skeleton still does all the animation.
const { abs, exp, sin, cos, max, min, hypot } = Math
const g = (x: number, w: number) => exp(-((x / w) ** 2))
const ramp = T.MathUtils.smoothstep
type V = { p: T.Vector3; n: T.Vector3; weights: number[] }

function splitSkin(mesh: T.SkinnedMesh) {
  const base = mesh.geometry,
    src = base.attributes
  const verts: V[] = [],
    byPoint = new Map<string, number>()
  const map: number[] = []
  let faces: number[] = []
  for (const i of base.index!.array) {
    if (map[i] === undefined) {
      const p = new T.Vector3()
        .fromBufferAttribute(src.position, i)
        .multiplyScalar(1000)
      const key = p
        .toArray()
        .map((v) => Math.round(v * 10))
        .join(',')
      const n = new T.Vector3().fromBufferAttribute(src.normal, i)
      if (!byPoint.has(key)) {
        const weights = []
        for (let j = 0; j < 4; j++)
          weights.push(
            src.skinIndex.array[i * 4 + j],
            src.skinWeight.array[i * 4 + j]
          )
        byPoint.set(key, verts.length)
        verts.push({ p, n, weights })
      } else verts[byPoint.get(key)!].n.add(n)
      map[i] = byPoint.get(key)!
    }
    faces.push(map[i])
  }
  for (const v of verts) v.n.normalize()
  const neighbors = () => verts.map(() => new Set<number>())
  function relax(factor: number) {
    const near = neighbors()
    for (let i = 0; i < faces.length; i += 3) {
      const a = faces[i],
        b = faces[i + 1],
        c = faces[i + 2]
      near[a].add(b).add(c)
      near[b].add(a).add(c)
      near[c].add(b).add(a)
    }
    const next = near.map((set, i) => {
      const { p, n } = verts[i]
      const sum = new T.Vector3()
      for (const j of set) sum.add(verts[j].p)
      const t = p.y < 800 ? factor * 1.45 : factor
      // Move along the normal only, preserving the armholes and crotch.
      return n.dot(sum.divideScalar(set.size || 1).sub(p)) * t
    })
    verts.forEach(({ p, n }, i) => p.addScaledVector(n, next[i]))
  }
  relax(0.44)
  for (const limit of [23, 20]) {
    const edges = new Map<number, number>(),
      out: number[] = []
    const stride = verts.length
    function cut(a: number, b: number) {
      const A = verts[a],
        B = verts[b]
      // Reserve the finer spacing for areas with short compression folds.
      const y = (A.p.y + B.p.y) * 0.5
      const spacing = limit + (y > 570 && y < 1000 ? 5 : 0)
      if (A.p.distanceToSquared(B.p) < spacing * spacing) return -1
      const key = min(a, b) * stride + max(a, b)
      const known = edges.get(key)
      if (known !== undefined) return known
      const weights = A.weights.slice()
      if (!A.weights.every((v, i) => v === B.weights[i])) {
        const mix = new Map<number, number>()
        for (const w of [A.weights, B.weights])
          for (let j = 0; j < 8; j += 2)
            if (w[j + 1]) mix.set(w[j], (mix.get(w[j]) || 0) + w[j + 1])
        const best = Array.from(mix)
          .sort((a, b) => b[1] - a[1])
          .slice(0, 4)
        const total = best.reduce((s, w) => s + w[1], 0)
        weights.fill(0)
        best.forEach(([bone, w], i) => {
          weights[2 * i] = bone
          weights[2 * i + 1] = w / total
        })
      }
      const index = verts.length
      verts.push({
        p: A.p.clone().lerp(B.p, 0.5),
        n: A.n.clone().add(B.n).normalize(),
        weights,
      })
      edges.set(key, index)
      return index
    }
    function stitch(
      a: number,
      b: number,
      c: number,
      x: number,
      y: number,
      z: number
    ) {
      if (x < 0 && y < 0 && z < 0) out.push(a, b, c)
      else if (x >= 0 && y >= 0 && z >= 0)
        out.push(a, x, z, x, b, y, y, c, z, x, y, z)
      else if (x >= 0 && y < 0 && z < 0) out.push(a, x, c, x, b, c)
      else if (x >= 0 && y >= 0 && z < 0) out.push(x, b, y, a, x, y, a, y, c)
      else stitch(b, c, a, y, z, x)
    }
    for (let i = 0; i < faces.length; i += 3) {
      const a = faces[i],
        b = faces[i + 1],
        c = faces[i + 2]
      stitch(a, b, c, cut(a, b), cut(b, c), cut(c, a))
    }
    faces = out
    relax(0.29)
  }
  const geometry = new T.BufferGeometry()
  geometry.setIndex(faces)
  geometry.setAttribute(
    'skinIndex',
    new T.Uint16BufferAttribute(
      verts.flatMap((v) => v.weights.filter((_, i) => !(i % 2))),
      4
    )
  )
  geometry.setAttribute(
    'skinWeight',
    new T.Float32BufferAttribute(
      verts.flatMap((v) => v.weights.filter((_, i) => i % 2)),
      4
    )
  )
  mesh.geometry = geometry
  base.dispose()
  return verts
}

const linen = 0xead6af,
  twill = 0x727749
export function drape(
  h: Human,
  fabric: T.MeshStandardMaterial,
  worker = false
) {
  const arm = (p: T.Vector3) =>
    0.675 * (abs(p.x) - 0.1645) + 0.738 * (1.35 - p.y)
  const mesh = h.surface('garment', fabric, {
    pick: (p: T.Vector3) =>
      p.y < 0.154 ||
      p.y > 1.44 ||
      (abs(p.x) > 0.209 && p.y > 0.94 && arm(p) > 0.18)
        ? -1
        : 0,
  })
  const verts = splitSkin(mesh)
  const shirt = new T.Color(worker ? 0x2e567a : linen)
  const trousers = new T.Color(worker ? 0x21364a : twill)
  const worn = new T.Color(worker ? 0x7593a6 : 0xc4b487)
  const color = new T.Color()
  const rgb = [],
    points = []
  for (const { p, n } of verts) {
    const y = p.y,
      x = abs(p.x),
      s = Math.sign(p.x),
      z = p.z
    const front = ramp(n.z, -0.16, 0.66)
    const side = ramp(abs(n.x), 0.25, 0.86)
    let loft = 0,
      wear = 0,
      value = 0.99
    function crease(d: number, width: number, depth: number) {
      if (worker) width *= 1.24
      const lip = g(d, width),
        valley = g(d + width * 1.25, width * 0.8)
      loft += depth * (lip - 0.52 * valley)
      value += 0.024 * depth * (0.65 * lip - 1.5 * valley)
      wear += 0.006 * depth * lip
    }
    if (x > 186 && y > 1035) {
      const d = 0.675 * (x - 164.5) + 0.738 * (1350 - y)
      const a = Math.atan2(z - 22, (x - 164) * 0.738 + (y - 1350) * 0.675)
      loft = 2 + 5 * ramp(d, 15, 126) + (worker ? 4 * g(d - 91, 60) : 0)
      crease(d - 142 + 11 * sin(2 * a + s) + 8 * cos(a), 11, 6)
      crease(d - 106 + 15 * sin(a + 0.7 * s), 16, 4)
      crease(d - 71 + 25 * cos(a - 0.3), 14, 3.4)
      loft -= 17 * ramp(d, 151, 177)
      value -= 0.26 * g(d - 158, 16)
      wear += 0.15 * g(d - 51, 58) * ramp(n.y, 0.1, 0.8)
    } else if (y >= 1002) {
      // The sides blouse above the belt. Diagonal folds open out from the
      // waistband and underarms, leaving the button band relatively flat.
      const tuck = g(y - 1070, 62)
      const hang = g(y - 1112, 97)
      const angle = Math.atan2(p.x, z - 32)
      const bias = sin(angle * 5 + 0.005 * y)
      const draw = ramp(x, 14, 108),
        fadeSide = g(angle - s * 1.5, 0.92)
      loft =
        4 +
        tuck *
          draw *
          (6 +
            4 * sin(angle * 11 + 0.011 * y) +
            3 * sin(angle * 17 - 0.019 * y))
      loft +=
        hang *
        draw *
        (2.4 * sin(angle * 7 - 0.009 * y) + 1.5 * sin(angle * 13 + 0.016 * y))
      loft += (worker ? 15 * hang : 10 * tuck) * ramp(y, 1020, 1070) * draw
      loft -= ramp(1065 - y, 0, 45) * 1.8
      crease(
        y - 1049 - 0.1 * x + 4 * s + 3 * bias,
        11,
        7.5 * (0.34 + 0.66 * draw)
      )
      crease(
        y - 1080 - 0.27 * x + 12 * s + 11 * bias,
        12,
        (4.6 + 4.9 * fadeSide) * draw
      )
      crease(
        y - 1108 - 0.39 * x - 9 * s + 10 * sin(5 * angle),
        14,
        5.4 * draw * (0.76 + 0.52 * sin(angle * 4))
      )
      crease(y - 1187 - 0.34 * x + 9 * s + 7 * bias, 13, 4.8 * draw * side)
      crease(y - 1152 - 0.49 * x + 5 * s, 14, 3.4 * draw)
      crease(y - 1328 + 0.2 * x + 5 * bias, 20, 2.1 * draw)
      value -= 0.37 * g(y - 1024, 20) + 0.35 * g(y - 1395, 57) * g(x, 103)
      value -= front * 0.18 * g(x - 13, 5)
      if (!worker) {
        const pocket =
          g(max(0, x - 116, 36 - x), 9) * g(max(0, abs(y - 1244) - 40), 9)
        const strap = g(p.x + 141, 24) * g(y - 1270, 131)
        value -= front * 0.32 * (pocket + strap)
      }
      value -= 0.2 * g(x - 165, 37) * g(y - 1240, 79)
    } else {
      const legCenter = 101 + (870 - y) * 0.1
      const a = Math.atan2(x - legCenter, z - 42)
      const knee = g(y - 486, 59)
      const calf = ramp(820 - y, 0, 340)
      const ankle = g(y - 244, 53)
      loft = 7 + calf * (9 - 3 * knee) + ankle * 9
      // Extra ease down the outer leg without filling the gap at the inseam.
      const ease = ramp(y, 200, 310) * ramp(940 - y, 0, 180) * ramp(x, 0, 80)
      loft += (worker ? 10 : 4) * ease * ramp(s * n.x, -0.87, 0.1)
      loft +=
        ramp(870 - y, 0, 235) *
        (2.9 * sin(5 * a + 0.011 * y + s) + 1.8 * sin(9 * a - 0.014 * y))
      const back = 1 - front
      const bend = sin(a + 1.4 * s)
      // Stress lines at hip, knee, and where the hem stacks on the boot.
      crease(
        y - 835 + 0.39 * (x - 105) + 10 * s,
        17,
        8.5 * front * ramp(x, 22, 98)
      )
      crease(
        y - 800 + 0.26 * (x - 95) + 8 * s,
        15,
        5.4 * front * ramp(x, 30, 97)
      )
      crease(y - 511 - 0.34 * (x - 145) + 14 * bend, 18, 5.2 + 2 * back)
      crease(y - 467 + 0.29 * (x - 145) + 9 * bend, 13, 5.9 + 2.8 * back)
      crease(y - 423 + 0.27 * (x - 145) - 10 * bend, 15, 6.5)
      crease(y - 287 + 0.28 * (x - 155) + 12 * bend, 17, 5.3)
      crease(y - 244 - 0.21 * (x - 151) - 6 * bend, 12, 8.1)
      crease(y - 218 + 0.23 * (x - 155) + 8 * bend, 12, 7.8)
      wear +=
        0.14 * knee * front + 0.06 * ankle + 0.045 * g(y - 674, 122) * front
      value -= 0.34 * g(y - 991, 27) + 0.29 * g(y - 199, 14)
      value -= 0.17 * side * g(z - 18, 8) * ramp(906 - y, 0, 162)
      value -= 0.19 * side * g(y - 629, 91) * g(z - 79, 79)
      value -= 0.28 * g(x, 26) * g(y - 811, 79)
      value -= 0.26 * ramp(-s * n.x, 0, 0.9) * g(y - 693, 160)
      // Keep the narrow centre seam from folding through itself.
      loft *= ramp(x, 0, 19)
    }
    p.addScaledVector(n, loft)
    if (y > 1400 && x < 100) {
      const tuck = ramp(y, 1400, 1440) * ramp(100 - x, 0, 25)
      p.y -= 15 * tuck
      p.x *= 1 - 0.16 * tuck
      p.z += (15 - z) * 0.16 * tuck
    }
    // Linen bridges small hollows under the pockets instead of tracing them.
    if (!worker && y > 1065 && y < 1320 && x < 153 && z > 85) {
      const blend =
        ramp(y, 1065, 1150) *
        ramp(1320 - y, 0, 75) *
        ramp(153 - x, 0, 47) *
        front
      const bridge = 165 + 3 * g(y - 1220, 63) - 14 * (x / 129) ** 4
      p.z += max(0, bridge - p.z) * 0.87 * blend
    }
    if (y < 250) {
      const dx = p.x - s * 173,
        dz = p.z - 23
      const radius = hypot(dx, dz) || 1
      const hem = ramp(236 - y, 0, 44)
      const fit = min(radius, 55 + 19 * ramp(y, 150, 183))
      const scale = hem * (1 - fit / radius)
      p.x -= scale * dx
      p.z -= scale * dz
    }
    points.push(p.x * 0.001, p.y * 0.001, p.z * 0.001)
    color.copy(y > 1002 ? shirt : trousers)
    color.lerp(worn, worker ? wear * 0.44 : wear).multiplyScalar(value)
    rgb.push(color.r, color.g, color.b)
  }
  const geo = mesh.geometry
  geo.setAttribute('position', new T.Float32BufferAttribute(points, 3))
  geo.setAttribute('color', new T.Float32BufferAttribute(rgb, 3))
  geo.computeVertexNormals()
  const normals = geo.attributes.normal
  const v = new T.Vector3()
  verts.forEach(({ n }, i) => {
    v.fromBufferAttribute(normals, i).lerp(n, 0.23).normalize()
    normals.setXYZ(i, v.x, v.y, v.z)
  })
  weather(geo, fabric, 1000)
  mesh.normalizeSkinWeights()
  mesh.castShadow = true
  return mesh
}

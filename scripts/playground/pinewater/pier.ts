import * as T from 'three'
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { seedRandom } from './world'

const { cos, sin, PI, exp, floor, max } = Math
const turn = PI * 2

// Saw marks, sun-bleached fibres and the dark, oval knots in rough cedar.
// The long (u) axis runs down the length of a board or piling.
function cedar() {
  const random = seedRandom()
  const w = 1024,
    h = 512
  const pixels = new Uint8ClampedArray(w * h * 4)
  const grain = Array.from({ length: h }, () => random() - 0.5)
  const knots = Array.from({ length: 13 }, () => [random() * w, random() * h])
  const bend = new Float32Array(w * h),
    core = new Float32Array(w * h)
  for (const [cx, cy] of knots) {
    const size = 0.5 + random() * 0.6
    for (let j = -44; j <= 44; j++) {
      for (let i = -85; i <= 85; i++) {
        const x = i / (size * 29),
          y = j / (size * 15),
          d = x * x + y * y
        const k = (floor(cy + j + h) % h) * w + (floor(cx + i + w) % w)
        bend[k] += -j * 1.3 * exp(-d * 0.69)
        core[k] += 132 * exp(-d * 5) + 42 * exp(-d * 1.8) * sin(d * 23)
      }
    }
  }
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      const k = j * w + i,
        x = (turn * i) / w,
        y = (turn * j) / h
      const q =
        j +
        bend[k] +
        3 * sin(x + y * 4) +
        1.45 * sin(x * 3 - y) +
        0.33 * sin(x * 12 + y * 15)
      const arc = q * (turn / h)
      const latewood = max(0, sin(arc * 39 + 2.6 * sin(arc * 3 + x))) ** 4
      const fibre = grain[floor(q + h) % h]
      const split = max(0, -fibre - 0.41) * 850 * max(0, sin(3 * x + 7 * arc))
      const l =
        203 +
        fibre * 62 +
        15 * sin(8 * arc) +
        31 * (random() - 0.5) -
        39 * latewood -
        split -
        core[k]
      pixels[4 * k] = l
      pixels[4 * k + 1] = l
      pixels[4 * k + 2] = l
      pixels[4 * k + 3] = 255
    }
  }
  const t = new T.DataTexture(new Uint8Array(pixels.buffer), w, h)
  t.wrapS = t.wrapT = T.RepeatWrapping
  t.magFilter = T.LinearFilter
  t.minFilter = T.LinearMipmapLinearFilter
  t.anisotropy = 8
  t.colorSpace = T.SRGBColorSpace
  t.generateMipmaps = true
  t.needsUpdate = true
  return t
}

export function addPier(scene: T.Scene) {
  const random = seedRandom(),
    v = (x: number, y: number, z: number) => new T.Vector3(x, y, z)
  const wood: T.BufferGeometry[] = [],
    fittings: T.BufferGeometry[] = []
  const brass = 0xcd9552,
    iron = 0x393736,
    hemp = 0xbfa278
  function part(g: T.BufferGeometry, tint: number, axis?: 'x' | 'y' | 'z') {
    const geo = g.index ? g.toNonIndexed() : g
    const { position: p, uv, normal } = geo.attributes
    const colors = [],
      c = new T.Color(tint)
    const du = random(),
      dv = random()
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i),
        y = p.getY(i),
        z = p.getZ(i)
      if (axis === 'z') {
        uv.setXY(i, du + z / 2.8, dv + (x + y) / 1.1)
      }
      if (axis === 'x') {
        uv.setXY(i, du + x / 2.8, dv + (y + z) / 1.1)
      }
      if (axis === 'y') {
        if (Math.abs(normal.getY(i)) > 0.95) {
          uv.setXY(i, x * 1.8, z * 1.8)
        } else {
          uv.setXY(i, du + y / 2.4, dv + uv.getX(i))
        }
      }
      // Damp waterline, shaded joints, and the lighter cut end of each post.
      const wet = axis ? T.MathUtils.clamp(0.58 + 2 * y, 0.26, 1) : 1
      const light = wet * (axis === 'y' && normal.getY(i) > 0.95 ? 1.84 : 1)
      colors.push(c.r * light, c.g * light, c.b * light)
    }
    geo.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
    if (axis) {
      wood.push(geo)
    } else {
      fittings.push(geo)
    }
  }
  function line(points: T.Vector3[], r: number, tint = hemp, steps = 18) {
    const rope = new T.TubeGeometry(new T.CatmullRomCurve3(points), steps, r, 8)
    // Strands spiral slowly along the hawser.
    const { position: p, uv } = rope.attributes
    for (let i = 0; i < p.count; i++) {
      const q = sin(3 * turn * uv.getY(i) - turn * uv.getX(i) * steps * 0.42)
      const a = rope.attributes.normal
      const d = q * r * 0.074
      p.setXYZ(
        i,
        p.getX(i) + d * a.getX(i),
        p.getY(i) + d * a.getY(i),
        p.getZ(i) + d * a.getZ(i)
      )
    }
    rope.computeVertexNormals()
    part(rope, tint)
  }
  function disc(
    x: number,
    y: number,
    z: number,
    r: number,
    h: number,
    color: number
  ) {
    part(new T.CylinderGeometry(r, r, h, 10).translate(x, y, z), color)
  }

  // Match the walk surface and the canoe's clearance envelope in world.ts.
  for (const z of [5.07, 6.93, 6]) {
    part(
      new RoundedBoxGeometry(9.85, 0.18, 0.14, 1, 0.008).translate(
        -14.93,
        -0.055,
        z
      ),
      0x725441,
      'x'
    )
  }
  for (let i = 0; i < 50; i++) {
    const x = -10.09 - i * 0.198
    const g = new RoundedBoxGeometry(
      0.191,
      0.069,
      2.346 + 0.016 * random(),
      1,
      0.006
    )
    g.translate(x, 0.0705, 6)
    const tint = [0xd2aa84, 0xdcaf87, 0xd3b496, 0xc9a07f, 0xbf9674][
      floor(random() * 5)
    ]
    part(g, tint, 'z')
    for (const z of [5.07, 6.93]) {
      for (const side of [-1, 1]) {
        const u = x + 0.052 * side + 0.006 * random(),
          w = z + 0.011 * random()
        disc(u, 0.105, w, 0.0115, 0.0018, 0x644537)
        disc(u, 0.106, w, 0.0075, 0.002, iron)
      }
    }
  }

  for (const side of [-1, 1]) {
    const z = 6 + side * 1.122
    for (let i = 0; i < 5; i++) {
      const x = -10.55 - i * 2.22
      const top = 0.743 + 0.042 * random()
      const post = new T.CylinderGeometry(0.1, 0.118, top + 0.78, 26, 6)
      post.translate(x, (top - 0.78) * 0.5, z)
      part(post, 0x96674a, 'y')
      for (const r of [0.025, 0.052, 0.071, 0.083, 0.094]) {
        part(
          new T.TorusGeometry(r, 0.0011, 4, 36)
            .rotateX(PI / 2)
            .translate(x, top, z),
          0x895c3e
        )
      }
      const wrap = Array.from({ length: 73 }, (_, n) => {
        const a = n / 72
        return v(
          x + cos(a * turn * 3) * 0.113,
          0.482 + a * 0.114,
          z + sin(a * turn * 3) * 0.113
        )
      })
      line(wrap, 0.019, hemp, 96)
      part(
        new T.TorusGeometry(0.106, 0.007, 7, 32)
          .rotateX(PI / 2)
          .translate(x, 0.675, z),
        iron
      )
      // Leave an open boarding span opposite the seats.
      if (i !== 4 && !(side === 1 && i === 2)) {
        line(
          [
            v(x - 0.102, 0.55, z),
            v(x - 0.57, 0.41, z),
            v(x - 1.11, 0.364, z),
            v(x - 1.65, 0.41, z),
            v(x - 2.118, 0.55, z),
          ],
          0.018,
          hemp,
          84
        )
      }
    }
  }
  for (const x of [-13.76, -18.44]) {
    const z = 6.956
    part(
      new RoundedBoxGeometry(0.241, 0.023, 0.085, 1, 0.009).translate(
        x,
        0.116,
        z
      ),
      iron
    )
    for (const s of [-1, 1]) {
      disc(x + s * 0.093, 0.128, z, 0.009, 0.009, brass)
      disc(x + s * 0.045, 0.152, z, 0.021, 0.066, iron)
    }
    line(
      [
        v(x - 0.154, 0.204, z),
        v(x - 0.104, 0.185, z),
        v(x, 0.178, z),
        v(x + 0.104, 0.185, z),
        v(x + 0.154, 0.204, z),
      ],
      0.017,
      iron,
      16
    )
  }
  // Lash the buoy to the inner face of the last piling, clear of the boat.
  const bx = -19.43,
    bz = 5.073
  for (let i = 0; i < 4; i++) {
    const a = (i * PI) / 2
    part(
      new T.TorusGeometry(0.264, 0.058, 14, 24, PI / 2)
        .rotateZ(a)
        .translate(bx, 0.435, bz),
      0xde5827
    )
    part(
      new T.TorusGeometry(0.264, 0.059, 14, 6, 0.36)
        .rotateZ(a - 0.18)
        .translate(bx, 0.435, bz),
      0xffedc9
    )
    const loop = Array.from({ length: 13 }, (_, j) => {
      const t = a + (j * PI) / 24,
        r = 0.305 + 0.041 * sin((j * PI) / 12)
      return v(bx + r * cos(t), 0.435 + r * sin(t), bz)
    })
    line(loop, 0.009, 0xe9c897, 20)
  }
  for (const side of [-1, 1]) {
    const x = bx + 0.045 * side
    line(
      [
        v(x, 0.659, bz + 0.015),
        v(x, 0.705, bz + 0.061),
        v(x, 0.759, bz),
        v(x, 0.731, bz - 0.076),
        v(x, 0.598, bz - 0.094),
        v(x, 0.56, bz - 0.117),
      ],
      0.009,
      0xb28a59,
      18
    )
  }

  const coil = Array.from({ length: 129 }, (_, i) => {
    const a = (turn * i) / 32,
      r = 0.069 + 0.00092 * i
    return v(-18.95 + r * cos(a), 0.12, 6.83 + r * sin(a))
  })
  line(coil, 0.014, hemp, 144)
  line(
    [
      coil[128],
      v(-18.74, 0.121, 6.86),
      v(-18.63, 0.12, 6.94),
      v(-18.5, 0.149, 6.98),
      v(-18.37, 0.152, 6.988),
      v(-18.35, 0.15, 6.96),
      v(-18.37, 0.15, 6.924),
      v(-18.48, 0.15, 6.922),
      v(-18.57, 0.12, 6.83),
    ],
    0.013,
    hemp,
    42
  )

  const map = cedar()
  const cedarPlanks = new T.MeshStandardMaterial({
    map,
    bumpMap: map,
    bumpScale: 0.004,
    vertexColors: true,
    roughness: 0.84,
  })
  cedarPlanks.addEventListener('dispose', () => map.dispose())
  for (const m of [
    new T.Mesh(mergeGeometries(wood), cedarPlanks),
    new T.Mesh(
      mergeGeometries(fittings),
      new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.73 })
    ),
  ]) {
    m.castShadow = m.receiveShadow = true
    m.userData.castSurface = true
    scene.add(m)
  }
}

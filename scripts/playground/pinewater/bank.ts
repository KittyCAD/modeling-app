import * as T from 'three'
import { seedRandom, shore } from './world'

const { sin, cos, abs, min, max, floor } = Math
const tau = 2 * Math.PI

// A gently scalloped apron. Leave the lilies and the canoe slip afloat.
const reach = (z: number) =>
  min(
    shore(z) + 12.53,
    0.465 + 0.082 * sin(z * 2.1) + 0.1 * cos(z * 4.7) + 0.042 * sin(z * 11.6)
  )
const slope = (f: number) => -0.24 * f * (0.57 + 0.43 * f)

function grit() {
  const n = 512,
    data = new Uint8Array(n * n * 4),
    random = seedRandom()
  const dot = (x: number, y: number, c: number) => {
    const k = ((x & 511) + ((y & 511) << 9)) * 4
    data[k] = data[k + 1] = data[k + 2] = min(255, max(0, c))
    data[k + 3] = 255
  }
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      dot(
        i,
        j,
        148 +
          102 * random() +
          17 * sin(0.098 * i + cos(0.147 * j)) +
          11 * cos(0.196 * j - 0.147 * i)
      )
    }
  }
  for (let i = 0; i < 7400; i++) {
    const x = floor(random() * n),
      z = floor(random() * n),
      r = 1 + random() ** 3 * 4
    const tint = 126 + random() * 111
    for (let u = -5; u <= 5; u++) {
      for (let v = -5; v <= 5; v++) {
        const d = (u * u + 1.51 * v * v) / r ** 2
        if (d < 1) {
          dot(x + u, z + v, tint + ((v - u * 0.52) * 27) / r - 42 * d * d)
        }
      }
    }
  }
  const t = new T.DataTexture(data, n, n)
  t.generateMipmaps = true
  t.wrapS = t.wrapT = T.RepeatWrapping
  t.minFilter = T.LinearMipmapLinearFilter
  t.magFilter = T.LinearFilter
  t.anisotropy = 4
  t.needsUpdate = true
  return t
}

export function addBank(scene: T.Scene) {
  const map = grit(),
    random = seedRandom()
  const p: number[] = [],
    uv: number[] = [],
    c: number[] = [],
    idx: number[] = []
  function vertex(x: number, y: number, z: number, tint: number, k: number) {
    p.push(x, y, z)
    uv.push(x * 0.88, z * 0.88)
    const color = new T.Color(tint).multiplyScalar(k)
    c.push(color.r, color.g, color.b)
    return p.length / 3 - 1
  }
  // The upper ring coincides exactly with the quarter-metre meadow samples.
  const bands = 9
  for (let i = 0; i <= 152; i++) {
    const z = i * 0.25 - 11
    for (let j = 0; j < bands; j++) {
      const f = j * 0.18
      const y = slope(f) + f * (random() - 0.5) * 0.049
      const k =
        1.25 *
        (0.84 + 0.29 * random()) *
        (1 - 0.53 * T.MathUtils.smoothstep(-y, 0.09, 0.251))
      const m = vertex(shore(z) - f * reach(z), y, z, 0xb38e69, k)
      if (i && j) {
        idx.push(m - bands - 1, m, m - 1, m, m - bands - 1, m - bands)
      }
    }
  }
  // Continue the dock-side sand around the island, fanning out at corners.
  // Keep the waterline inside the shallow part of the swimming transition.
  let previous = 152 * bands
  function strip(next: number, corner: boolean) {
    for (let j = 1; j < bands; j++) {
      const a = previous + j, b = next + j
      if (!corner || j > 1) idx.push(a - 1, b, b - 1)
      idx.push(b, a - 1, a)
    }
    previous = next
  }
  const coast = [
    [shore(27), 27, Math.PI],
    [30, 27, Math.PI / 2],
    [30, -11, 0],
    [shore(-11), -11, -Math.PI / 2],
  ]
  for (let i = 0; i < coast.length; i++) {
    const [x,z,angle] = coast[i]
    const [u,v] = coast[i+1] ?? coast[i]
    const steps = Math.ceil(Math.hypot(u-x,v-z)*4)
    for (let n = -5; n < steps; n++) {
      const t = n > 0 ? n / steps : 0
      const a = angle - Math.PI / 2 * (1 + min(n,0)/6)
      const X = x + (u-x)*t, Z = z + (v-z)*t
      const width = .56 + .15*sin(X*1.3+Z) + .09*cos(Z*3-X*4) + .05*sin(13*(X+Z)+a)
      const start = p.length / 3
      for (let j = 0; j < bands; j++) {
        const f = j*.18, d = f*width
        vertex(X+d*cos(a), slope(f), Z+d*sin(a), 0xb38e69,
          (1.15 + .14*cos(18*X+21*Z+j)) * (1-.53*T.MathUtils.smoothstep(f,.5,1)))
      }
      strip(start, n <= 0 && (i === 0 || n !== -5))
    }
  }
  strip(0,true)
  const edge = new T.BufferGeometry()
  edge.setAttribute('position', new T.Float32BufferAttribute(p, 3))
  edge.setAttribute('uv', new T.Float32BufferAttribute(uv, 2))
  edge.setAttribute('color', new T.Float32BufferAttribute(c, 3))
  edge.setIndex(idx)
  edge.computeVertexNormals()
  const soil = new T.MeshLambertMaterial({
    map,
    vertexColors: true,
    side: T.DoubleSide,
  })
  soil.addEventListener('dispose', () => map.dispose())
  const bank = new T.Mesh(edge, soil)
  bank.receiveShadow = true
  bank.userData.castSurface = true
  scene.add(bank)

  const rockMaterial = new T.MeshLambertMaterial({ vertexColors: true, map })
  const stones = new T.IcosahedronGeometry(1, 2)
  const points = stones.attributes.position,
    tint = []
  // Wear down the edges and darken each stone where it meets the wet sand.
  for (let i = 0; i < points.count; i++) {
    const x = points.getX(i),
      y = points.getY(i),
      z = points.getZ(i)
    const irregular =
      1 + 0.12 * sin(4 * x + 2 * y) * cos(z * 3) + 0.05 * sin(8 * y - 3 * z)
    points.setXYZ(i, x * irregular, min(0.84, y) * irregular, z * irregular)
    const light = 0.58 + T.MathUtils.smoothstep(y, -0.5, 0.82) * 0.72
    tint.push(light, light, light)
  }
  stones.setAttribute('color', new T.Float32BufferAttribute(tint, 3))
  const gravel = new T.IcosahedronGeometry(1, 0)
  gravel.setAttribute(
    'color',
    new T.Float32BufferAttribute(
      Array(gravel.attributes.position.count * 3).fill(1),
      3
    )
  )
  const large = new T.InstancedMesh(stones, rockMaterial, 260)
  const small = new T.InstancedMesh(gravel, rockMaterial, 4800)
  large.count = small.count = 0
  large.castShadow = large.receiveShadow = small.receiveShadow = true
  large.userData.castSurface = true
  scene.add(large, small)
  const pose = new T.Object3D(),
    color = new T.Color()
  const palette = [
    0x938578, 0x756e65, 0xa89e87, 0xc7b594, 0xb49b80, 0x716660, 0x8d8a7f,
  ]
  function place(z: number, f: number, r: number) {
    if (z < -10.8 || z > 26.8 || abs(z - 6) < 1.34) {
      return
    }
    const mesh = r > 0.063 ? large : small
    if (mesh.count >= mesh.instanceMatrix.count) {
      return
    }
    // Use the actual triangle, including the little dips on the wet edge.
    // The smallest pebbles would hover if placed on the smooth profile.
    const u = (z + 11) * 4,
      v = max(0, f) / 0.18
    const a = 3 * (floor(u) * bands + floor(v))
    const s = u - floor(u),
      t = v - floor(v)
    const b = a + 3 * (s > t ? bands : 1),
      d = a + 3 * (bands + 1)
    const point = (k: number) =>
      p[a + k] * (1 - max(s, t)) + p[b + k] * abs(s - t) + p[d + k] * min(s, t)
    const x = point(0) - reach(z) * min(f, 0)
    if (x - r * 1.4 < -12.58 || x + r * 1.4 > shore(z) + 0.4) {
      return
    }
    const h = r * (0.44 + 0.46 * random())
    pose.position.set(x, point(1) - h * 0.12, z)
    pose.scale.set(r, h, r * (0.56 + 0.64 * random()))
    pose.rotation.set(0.37 * (random() - 0.5), random() * tau, 0.16, 'ZXY')
    pose.updateMatrix()
    color.setHex(palette[floor(random() * palette.length)])
    color.multiplyScalar((1.05 + 0.32 * random()) * (1 - 0.28 * max(0, f)))
    mesh.setColorAt(mesh.count, color)
    mesh.setMatrixAt(mesh.count++, pose.matrix)
  }
  for (let i = 0; i < 3900; i++) {
    place(
      random() * 38 - 11,
      random() * 1.72 - 0.74,
      0.008 + 0.05 * random() ** 3
    )
  }
  for (let i = 0; i < 42; i++) {
    const z = random() * 38 - 11,
      f = random() * 0.84 + 0.08,
      r = 0.11 + random() ** 1.55 * 0.27
    place(z, f, r)
    for (let j = 0; j < 6; j++) {
      place(
        z + random() * r * 5 - r * 2.5,
        f + random() - 0.52,
        0.045 + random() * r * 0.52
      )
    }
  }
}

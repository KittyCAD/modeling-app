import type { Human } from '@src/lib/playground/standalone/humanoid'
import * as T from 'three'
import { tau } from '@src/lib/playground/standalone/ranger/rangerShape'

function paint(size: number, draw: (c: CanvasRenderingContext2D) => void) {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  draw(canvas.getContext('2d')!)
  const map = new T.CanvasTexture(canvas)
  map.colorSpace = T.SRGBColorSpace
  map.anisotropy = 4
  return map
}
type Attribute = T.BufferAttribute | T.InterleavedBufferAttribute
export type KeeperRig = Human & {
  eyes?: T.CanvasTexture
  smileShape?: Attribute
  smileAt?: (value: number, gap: number, weight?: number) => void
}
const faces = new WeakMap<object, Attribute>()
const bell = (a: number) => Math.exp(-a * a)
const ramp = T.MathUtils.smoothstep

// All distances here are bind-space mm. Keep the deformation continuous
// across UV duplicates and fade it out before the collar and hairline.
function sculpt(p: T.Vector3, i: number) {
  const x = p.x * 1000,
    y = p.y * 1000,
    z = p.z * 1000,
    a = Math.abs(x),
    s = Math.sign(x)
  if (y < 1406 || y > 1660 || a > 100) return
  const front = ramp(z, 55, 121)
  const neck =
    bell((y - 1462) / 38) * (1 - ramp(z, 67, 101)) * (1 - ramp(a, 44, 70))
  const jaw = bell((y - 1501) / 37) * ramp(z, 27, 98)
  const chin = bell((y - 1487) / 21) * front * bell(a / 31)
  const cheek = bell((a - 45) / 19) * bell((y - 1565) / 16) * front
  const hollow = bell((a - 46) / 17) * bell((y - 1533) / 21) * front
  const nose = bell((y - 1556) / 15) * ramp(z, 139, 161)
  const bridge = bell((y - 1577) / 19) * bell(a / 7) * ramp(z, 135, 150)
  const smile = bell((a - 22) / 12) * bell((y - 1522) / 15) * front
  const lower = bell((y - 1518) / 6) * bell(a / 15) * ramp(z, 141, 149)
  const orbit = bell((a - 30) / 23) * bell((y - 1586) / 15) * ramp(z, 97, 124)
  let width =
    x *
    (1 -
      0.145 * neck -
      0.08 * jaw * ramp(a, 9, 38) -
      0.038 * chin -
      0.065 * nose)
  width += s * (0.8 * cheek - 1.14 * hollow + 0.053 * (a - 30) * orbit)
  if (i === 66 || i === 7458) width -= s * 0.18
  const height =
    y -
    0.28 * chin +
    0.8 * nose +
    (1.15 + 0.24 * s) * smile +
    1.2 * cheek +
    orbit * (0.048 * (y - 1586) + 0.037 * (a - 30) + 0.42)
  const depth =
    z -
    0.11 * (z - 32) * neck +
    1.05 * chin -
    1.9 * jaw +
    2.5 * cheek -
    1.6 * hollow +
    0.6 * bridge -
    4.45 * nose * bell(a / 10) -
    0.85 * smile +
    1.85 * lower -
    1.6 * front * bell(a / 17) * bell((y - 1532) / 7)
  const seal = bell((y - 1522) / 5) * (1 - ramp(a, 21, 25)) * ramp(z, 127, 138)
  p.set(
    width * 0.001,
    (height + (1522 - y) * 0.53 * seal) * 0.001,
    depth * 0.001
  )
}

import source from '@src/lib/playground/standalone/ranger/rangerAtlas.json'

// Calibrate the material in the unposed mesh. The eye loops bound the texture
// so the eyeballs, their highlights, the eyelids and eyelashes can move freely.
function surfaceUV(p: T.Vector3) {
  const x = p.x * 1000,
    y = p.y * 1000,
    z = p.z * 1000,
    a = Math.abs(x)
  const aroundEye = ramp(y, 1561, 1582) * (1 - ramp(y, 1599, 1619))
  const mouth = bell((y - 1523) / 19) * (1 - ramp(a, 24, 44))
  const nose = bell((y - 1550) / 16) * (1 - ramp(a, 14, 26))
  const u =
    627 + 9 * mouth + x * (7.04 + 0.78 * mouth + 0.33 * aroundEye - 0.12 * nose)
  const eye = 503 - (y - 1586.2) * 6.69 + Math.max(0, 28 - a) * 0.74
  const lips =
    950 - (y - 1522.5) * (y > 1523 ? 6.3 : 8.35) - 8 * ramp(a, 14, 24)
  const noseV = 790 - (y - 1550) * 6.9
  let v = 503 - (y - 1586.2) * 7.19
  v = T.MathUtils.lerp(v, noseV, nose)
  v = T.MathUtils.lerp(v, eye, aroundEye)
  v = T.MathUtils.lerp(v, lips, mouth)
  const cheekLimit = 27 + 33 * ramp(y, 1489, 1557)
  const edge =
    (1 - ramp(a, cheekLimit - 16, cheekLimit)) *
    ramp(y, 1488, 1506) *
    (1 - ramp(y, 1631, 1646)) *
    ramp(z, 64, 99)
  const depth = z + 0.016 * a * a
  const inside =
    (1 - ramp(depth, 147, 150)) *
    (1 - ramp(Math.abs(y - 1522.3), 0.7, 3.1)) *
    (1 - ramp(a, 19.3, 23.5))
  const corner = bell((a - 22) / 2.5) * bell((y - 1521.7) / 2.3)
  const shadow = Math.max(
    inside,
    corner,
    (1 - ramp(depth, 148.5, 151)) *
      (1 - ramp(Math.abs(y - 1522), 1.3, 3.2)) *
      (1 - ramp(a, 21, 24))
  )
  return [
    T.MathUtils.clamp(u, 627 - cheekLimit * 7.25, 627 + cheekLimit * 7.25) /
      1254,
    1 - T.MathUtils.clamp(v, 45, 1190) / 1254,
    edge,
    shadow,
  ]
}

export function skin(h: KeeperRig) {
  let finish: () => void
  const ready = new Promise<void>((resolve) => {
    finish = resolve
  })
  const map = new T.TextureLoader().load(
    source.albedo,
    () => finish(),
    undefined,
    () => finish()
  )
  map.colorSpace = T.SRGBColorSpace
  map.anisotropy = 4
  const mat = new T.MeshStandardMaterial({
    map,
    vertexColors: true,
    roughness: 0.78,
  })
  mat.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <color_fragment>',
      `
      diffuseColor.rgb=mix(vec3(.839,.419,.25),diffuseColor.rgb*vec3(1.12,1.22,1.26),vColor.r*.89);
      diffuseColor.rgb*=vec3(1.)+vec3(.058,-.033,-.017)*vColor.b;
      diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.054,.011,.012),vColor.g*.96);
    `
    )
  }
  const coords: number[][] = []
  const mesh = h.surface('body', mat, {
    pick: (p: T.Vector3) =>
      p.y > 1.406 || (Math.abs(p.x) > 0.244 && p.y > 0.85) ? 0 : -1,
    edit: (p: T.Vector3, _n: T.Vector3, i: number) => {
      // Tuck the hidden base of the neck under the collar as the shoulders lift.
      if (p.y > 1.37 && p.y < 1.45 && Math.abs(p.x) < 0.13) {
        const tuck = 0.22 * (1 - ramp(p.y, 1.408, 1.45))
        p.x *= 1 - tuck
        p.z += (0.014 - p.z) * tuck
      }
      if (p.y > 1.47 && Math.abs(p.x) < 0.105 && p.z > 0.03)
        coords[i] = surfaceUV(p)
      sculpt(p, i)
    },
  })
  mesh.userData.loaded = false
  void ready.then(() => {
    mesh.userData.loaded = true
  })
  const geo = mesh.geometry,
    { position: p, uv, normal } = geo.attributes
  const tint = new T.BufferAttribute(new Float32Array(p.count * 3), 3)
  coords.forEach(([u, v, m, shade], i) => {
    tint.setXYZ(i, m, shade, 0)
    uv.setXY(i, u, v)
  })
  geo.setAttribute('color', tint)

  faces.set(h, p)
  const original = normal.clone()
  // Share normals at UV seams for each expression. Preserve the authored
  // normals on the hands and neck, which have no facial deformation.
  const seams = new Map<string, number[]>()
  for (let i = 0; i < p.count; i++) {
    if (p.getY(i) < 1.406 || Math.abs(p.getX(i)) > 0.1) continue
    const key = [p.getX(i), p.getY(i), p.getZ(i)].join(',')
    const group = seams.get(key) ?? []
    group.push(i)
    seams.set(key, group)
  }
  function normalsFor(shape: Attribute) {
    const scratch = original.clone()
    geo.setAttribute('position', shape)
    geo.setAttribute('normal', scratch)
    geo.computeVertexNormals()
    const result = original.clone(),
      sum = new T.Vector3(),
      v = new T.Vector3()
    for (const group of seams.values()) {
      sum.set(0, 0, 0)
      for (const i of group) sum.add(v.fromBufferAttribute(scratch, i))
      sum.normalize()
      for (const i of group) result.setXYZ(i, sum.x, sum.y, sum.z)
    }
    return result
  }
  // One broad muscle pull from the lip corners into the cheek. Evaluate
  // the shape on the skin itself, so the lip tint stays on its UVs.
  const smile = p.clone(),
    part = p.clone()
  smile.name = 'Smile'
  part.name = 'Part lips'
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i) * 1000,
      y = p.getY(i) * 1000,
      z = p.getZ(i) * 1000
    if (y < 1450 || y > 1644 || z < 60) continue
    const a = Math.abs(x),
      s = Math.sign(x)
    const front = ramp(z, 89, 133)
    const corner =
      bell((a - 24) / 16) *
      bell((y - 1524) / 18) *
      front *
      (1 - ramp(y, 1550, 1568))
    const cheek =
      bell((a - 39) / 20) *
      bell((y - 1552) / 20) *
      ramp(z, 80, 117) *
      (1 - ramp(y, 1561, 1572))
    const eye = bell((a - 32) / 16) * bell((y - 1577) / 8) * ramp(z, 91, 124)
    const brow = bell((a - 21) / 17) * bell((y - 1605) / 8) * ramp(z, 85, 124)
    const rise =
      (6.68 + 0.37 * s) * corner * ramp(a, 0, 23) +
      3.45 * cheek +
      2.48 * eye +
      3.4 * brow
    const back = 3.36 * corner * ramp(a, 1, 19)
    smile.setXYZ(
      i,
      (x + s * 3.96 * corner * ramp(a, 0, 16)) / 1000,
      (y + rise) / 1000,
      (z - back + 2.36 * cheek) / 1000
    )
    tint.setZ(i, cheek)
    // Opposite normals separate the two rings that meet at the lip seam.
    const seam = y - 1522.2 - original.getY(i) * 1.55
    const along = 1 - ramp(a, 5, 22.6)
    const gap = ramp(seam, -0.84, 0.84)
    const upper = 3.48 * bell((y - 1522) / 10) * front
    const lower = -3.25 * bell((y - 1522) / 22) * ramp(z, 92, 135)
    part.setY(i, (y + along * T.MathUtils.lerp(lower, upper, gap)) / 1000)
  }
  const restingNormals = normalsFor(p)
  geo.morphAttributes.position = [smile, part]
  geo.morphAttributes.normal = [normalsFor(smile), normalsFor(part)]
  geo.setAttribute('position', p)
  geo.setAttribute('normal', restingNormals)
  h.smileShape = smile
  mesh.updateMorphTargets()
  mesh.morphTargetInfluences![0] = 0.71
  mesh.castShadow = true
  return mesh
}

// Follow the actual anterior rim, including both short tear duct edges.
// All rim vertices carry full head weight, so these bind-space coordinates
// remain coincident with the skinned face under head and neck motion.
function aperture(p: Attribute, s: number) {
  function point(i: number) {
    const k = s < 0 ? i : i + (i > 5500 ? 7150 : 7392)
    return new T.Vector3().fromBufferAttribute(p, k).multiplyScalar(1000)
  }
  const top = [66, 63, 102, 60, 57, 54, 1, 0, 6, 9, 12, 15, 18, 21].map(point)
  const bottom = [
    66, 69, 72, 53, 5538, 50, 47, 44, 41, 36, 33, 30, 5536, 27, 24, 21,
  ].map(point)
  const xs = Array.from(new Set([...top, ...bottom].map((v) => s * v.x))).sort(
    (a, b) => a - b
  )
  function sample(row: T.Vector3[], x: number) {
    let j = 1
    while (j < row.length - 1 && s * row[j].x < x) j++
    const a = row[j - 1],
      b = row[j]
    return a.clone().lerp(b, (s * x - a.x) / (b.x - a.x))
  }
  // Split at every rim vertex so even the short edges at the corners
  // match exactly. Extra columns resolve the curve of the cornea.
  const columns: number[] = []
  xs.forEach((x, i) => {
    if (i) {
      const n = Math.ceil((x - xs[i - 1]) / 0.85)
      for (let j = 1; j < n; j++)
        columns.push(T.MathUtils.lerp(xs[i - 1], x, j / n))
    }
    columns.push(x)
  })
  return columns.map((x) => {
    const hi = sample(top, x),
      lo = sample(bottom, x)
    const u = (x - xs[0]) / (xs[xs.length - 1] - xs[0])
    return { hi, lo, u }
  })
}

export function portrait(head: T.Group, h: KeeperRig) {
  // A shallow upper dental arch behind the lip loops. Recess the sides
  // and soften their value so only the front catches the light.
  const enamel = new T.BufferGeometry()
  const points: number[] = [],
    tints: number[] = [],
    tri: number[] = []
  for (let j = 0; j <= 2; j++)
    for (let i = 0; i <= 48; i++) {
      const x = i - 24,
        y = 1521.48 + 0.0079 * x * x - 0.18 * Math.cos(x * 0.76)
      const z = 142 - 0.02 * x * x
      const relief = 1 - 0.13 * Math.pow(0.5 + 0.5 * Math.cos(0.76 * x), 6)
      const light =
        (1 - 0.81 * ramp(Math.abs(x), 6, 19)) * [0.31, 0.69, 0.13][j] * relief
      points.push(x, y + [0, 0.5, 7.1][j], z + [0, 0.34, -0.65][j])
      tints.push(0.79 * light, 0.66 * light, 0.57 * light)
      if (i < 48 && j < 2) {
        const k = i + j * 49
        tri.push(k, k + 1, k + 50, k, k + 50, k + 49)
      }
    }
  enamel.setAttribute('position', new T.Float32BufferAttribute(points, 3))
  enamel.setAttribute('color', new T.Float32BufferAttribute(tints, 3))
  enamel.setIndex(tri)
  const teeth = new T.Mesh(
    enamel,
    new T.MeshBasicMaterial({ vertexColors: true })
  )
  head.add(teeth)
  const eyes = paint(512, (c) => {
    const white = c.createRadialGradient(256, 291, 45, 256, 256, 225)
    white.addColorStop(0, '#ebdbcb')
    white.addColorStop(0.64, '#bc8875')
    white.addColorStop(1, '#8d544b')
    c.fillStyle = white
    c.fillRect(0, 0, 512, 512)
    c.translate(256, 256)
    const g = c.createRadialGradient(0, 0, 0, 0, 0, 82)
    ;[
      '#142022',
      '#335441',
      '#ac8c4a',
      '#758552',
      '#65744e',
      '#3b4638',
      '#282728',
    ].forEach((color, i) =>
      g.addColorStop([0, 0.43, 0.49, 0.63, 0.83, 0.95, 1][i], color)
    )
    c.fillStyle = g
    c.beginPath()
    c.arc(0, 0, 82, 0, tau)
    c.fill()
    c.save()
    for (let i = 0; i < 125; i++) {
      c.rotate(tau / 125)
      c.fillStyle = i % 3 ? '#e0df7738' : '#0a343955'
      c.fillRect(35 + 6 * Math.sin(i * 7), 0, 21 + 12 * Math.sin(i * 33), 1.4)
    }
    c.restore()
    c.fillStyle = '#101a1e'
    c.beginPath()
    c.arc(0, 0, 40, 0, tau)
    c.fill()
    for (const [x, y, r] of [
      [-24, -17, 14],
      [-9, -23, 5],
      [28, 21, 6],
    ]) {
      c.fillStyle = '#fffff9'
      c.beginPath()
      c.arc(x, y, r, 0, tau)
      c.fill()
    }
  })
  const update: Array<(close: number, value: number) => void> = []
  let squint = 0
  h.eyes = eyes
  const iris = new T.MeshBasicMaterial({
    map: eyes,
    vertexColors: true,
    side: T.DoubleSide,
  })
  const lid = new T.MeshStandardMaterial({
    color: 0xae6651,
    side: T.DoubleSide,
    roughness: 0.72,
  })
  const lash = new T.MeshStandardMaterial({
    color: 0x392122,
    side: T.DoubleSide,
    roughness: 0.8,
  })
  for (const s of [-1, 1]) {
    const rows = aperture(faces.get(h)!, s)
    const raised = aperture(h.smileShape!, s)
    const center = h.marks[s > 0 ? 'eyeL' : 'eyeR'].clone().multiplyScalar(1000)
    const width = rows.length
    const fan = rows.filter(({ u }, i) => u > 0.46 && u < 0.985 && i % 2 === 0)
    const strands = new T.BufferGeometry()
    const hairs = new T.BufferAttribute(new Float32Array(fan.length * 9 * 3), 3)
    strands.setAttribute('position', hairs)
    head.add(new T.Mesh(strands, lash))
    // Partition one curved surface at the moving lash line. The exposed
    // area shrinks during blinks without moving or squashing the iris.
    for (let layer = 0; layer < 3; layer++) {
      const steps = layer === 2 ? 2 : 12
      const geo = new T.PlaneGeometry(1, 1, width - 1, steps)
      const { position, uv } = geo.attributes
      if (!layer) {
        const colors: number[] = []
        for (let j = 0; j <= steps; j++)
          for (const { u } of rows) {
            const light =
              (0.81 - 0.31 * (j / steps) ** 2 - 0.22 * (2 * u - 1) ** 4) *
              (0.77 + 0.23 * Math.sin((Math.PI * j) / steps))
            colors.push(light, light, light)
          }
        geo.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
      }
      head.add(new T.Mesh(geo, [iris, lid, lash][layer]))
      update.push((close, value) => {
        rows.forEach(({ hi, lo, u }, i) => {
          const low = T.MathUtils.lerp(lo.y, raised[i].lo.y, value)
          const height = T.MathUtils.lerp(hi.y, raised[i].hi.y, value) - low
          const edge = (1 - close) * (1 - 0.07 * Math.sin(Math.PI * u))
          const curve = (v: number) =>
            T.MathUtils.lerp(lo.z, hi.z, v) +
            0.036 * height * height * v * (1 - v)
          const crease = edge + 0.56 * squint * close * Math.sin(Math.PI * u)
          const y = low + height * crease,
            z = curve(crease) + 0.38 * squint
          const thick = (0.6 + 1.68 * u) * Math.sin(Math.PI * u) ** 0.48
          for (let j = 0; j <= steps; j++) {
            const k = j * width + i,
              t = j / steps
            const v = layer === 0 ? t * edge : edge + t * (1 - edge)
            const py = layer === 2 ? y + t * thick : low + height * v
            const pz =
              layer === 2
                ? z + 0.22 + 0.46 * Math.sin(t * Math.PI) + t * 0.32
                : curve(v) +
                  (layer === 1 ? 0.36 * (1 - edge) * Math.sin(t * Math.PI) : 0)
            position.setXYZ(k, lo.x, py, pz)
            if (!layer)
              uv.setXY(
                k,
                0.5 + (lo.x - center.x + s * 0.54) / 47,
                0.5 + (py - center.y + 0.23) / 47
              )
          }
          if (layer === 2) {
            const index = fan.indexOf(rows[i])
            if (index < 0) return
            const length =
              (2.5 + 2.9 * u) * (0.86 + 0.14 * Math.sin(index * 13))
            const strand = (k: number, t: number, side: number) => {
              hairs.setXYZ(
                index * 9 + k,
                lo.x + s * (t * length * (u - 0.25) + side * 0.36 * (1 - t)),
                y +
                  0.46 * thick +
                  length * (0.18 * t + 0.59 * t * t - 0.73 * close * t),
                z + 0.48 + length * (t - 0.32 * t * t)
              )
            }
            strand(0, 0, -1)
            strand(1, 0, 1)
            strand(2, 0.5, 1)
            strand(3, 0, -1)
            strand(4, 0.5, 1)
            strand(5, 0.5, -1)
            strand(6, 0.5, -1)
            strand(7, 0.5, 1)
            strand(8, 1, 0)
          }
        })
        position.needsUpdate = true
        if (!layer) uv.needsUpdate = true
        else geo.computeVertexNormals()
        if (layer === 2) {
          hairs.needsUpdate = true
          strands.computeVertexNormals()
        }
      })
    }
  }
  let expression = 0.71,
    open = 0,
    blink = 0
  const face = h.root.getObjectByName('body') as T.SkinnedMesh
  const smileAt = (value: number, gap: number, weight = 1) => {
    const smile = T.MathUtils.lerp(expression, value, weight)
    const opening = T.MathUtils.lerp(open, gap, weight)
    face.morphTargetInfluences![0] = smile
    face.morphTargetInfluences![1] = opening
    teeth.visible = opening > 0.06
    const close = T.MathUtils.lerp(
      0.003 + 0.032 * smile,
      1,
      Math.sin((blink * Math.PI) / 2)
    )
    update.forEach((f) => f(close, smile))
  }
  h.smileAt = smileAt
  smileAt(expression, open)
  return (
    t: number,
    work: number,
    gesture: string,
    dt: number,
    salute: number
  ) => {
    const wave = gesture === 'wave' || gesture === 'salute'
    squint = ramp(salute, 0.5, 0.95)
    const idle = 0.71 + 0.045 * Math.sin(1.31 * t) + 0.034 * Math.sin(2.53 * t)
    const target = wave
      ? 0.945 + 0.052 * Math.sin(5.4 * t)
      : gesture === 'present'
        ? 0.83
        : gesture === 'scout'
          ? 0.52
          : idle
    expression = T.MathUtils.damp(
      expression,
      T.MathUtils.lerp(target, 0.48, work),
      7,
      dt
    )
    open = T.MathUtils.damp(
      open,
      wave
        ? 0.77 + 0.16 * Math.sin(5.4 * t - 0.5)
        : gesture === 'present'
          ? 0.28
          : 0,
      8,
      dt
    )
    blink = Math.max(
      squint,
      1 - Math.abs(((t + 0.7) % 4.19) - 2.1) / 0.105,
      1 - Math.abs((t % 7.8) - 5.6) / 0.09
    )
    smileAt(expression, open)
    eyes.offset.set(
      0.009 * Math.sin(1.52 * t) +
        0.01 *
          Math.tanh(6 * Math.sin(t * 1.95)) *
          Math.max(0, Math.sin(t * 1.41)),
      0.035 * work + 0.005 * Math.sin(2 * t)
    )
  }
}

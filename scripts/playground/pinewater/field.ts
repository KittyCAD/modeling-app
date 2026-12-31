import * as T from 'three'
import { pads, seedRandom, shore, type Wall } from './world'

const { floor, min, max, abs, sin, cos } = Math
const tau = 2 * Math.PI
const sat = (t: number) => min(1, max(0, t))
const scale = 28,
  width = 44 * scale,
  height = 38 * scale
const sample = (x: number, z: number) =>
  floor((z + 11) * scale) * width + floor((x + 14) * scale)

function texture(data: Uint8ClampedArray, w: number, h: number) {
  const t = new T.DataTexture(new Uint8Array(data.buffer), w, h)
  t.generateMipmaps = true
  t.minFilter = T.LinearMipmapLinearFilter
  t.magFilter = T.LinearFilter
  t.anisotropy = 8
  t.needsUpdate = true
  return t
}

// The small repeating height and albedo details use separate channels for
// turf and gravel. Wrap at the boundary so no seams appear at grazing angles.
function detailTexture() {
  const random = seedRandom(),
    n = 512
  const d = new Uint8ClampedArray(n * n * 4)
  const idx = (x: number, y: number) =>
    4 * ((floor(x) & 511) + ((floor(y) & 511) << 9))
  for (let i = 0; i < d.length; i += 4) {
    d[i] = 95 + 66 * random()
    d[i + 1] = 85 + 85 * random()
    d[i + 2] = 88 + 78 * random()
    d[i + 3] = 255
  }
  for (let i = 0; i < 17200; i++) {
    const x = random() * n,
      y = random() * n,
      a = random() * tau,
      l = 3 + 15 * random()
    const dx = cos(a),
      dy = sin(a)
    const value = 36 + random() * 147
    for (let j = 0; j < l; j++) {
      const t = j / l,
        k = idx(x + dx * j, y + dy * j + t * t * 2)
      d[k] = value + 54 * t
    }
  }
  for (let i = 0; i < 5800; i++) {
    const x = random() * n,
      y = random() * n,
      r = 0.5 + random() ** 4 * 4.9,
      tint = 95 + random() * 94
    const aspect = 1 + random() * 0.65,
      tilt = random() - 0.5
    for (let a = -6; a <= 6; a++) {
      for (let b = -6; b <= 6; b++) {
        const u = (a + b * tilt) / r,
          v = (b * aspect) / r
        if (u * u + v * v > 1.06) {
          continue
        }
        const k = idx(x + a, y + b) + 1
        d[k] = tint - (v + u * 0.35) * 43 - 37 * (u * u + v * v) ** 3
      }
    }
  }
  const map = texture(d, n, n)
  map.wrapS = map.wrapT = T.RepeatWrapping
  return map
}

function terrain(ground: T.Mesh, paths: number[][], walls: Wall[]) {
  const random = seedRandom()
  const count = width * height
  const cover = new Float32Array(count),
    density = new Float32Array(count)
  const wear = new Uint8Array(count),
    occlusion = new Uint8Array(count)
  const data = new Uint8ClampedArray(4 * count)
  function stamp(
    dst: Uint8Array,
    x: number,
    z: number,
    r: number,
    w: number,
    dx = 0,
    dz = 0,
    resolution = scale
  ) {
    const cx = (x + 14) * resolution,
      cz = (z + 11) * resolution,
      columns = 44 * resolution,
      rows = 38 * resolution
    dx *= resolution
    dz *= resolution
    r *= resolution
    for (let j = max(0, floor(cz - dz - r)); j < min(rows, cz + dz + r); j++) {
      const q = max(0, abs(j - cz) - dz)
      for (
        let i = max(0, floor(cx - dx - r));
        i < min(columns, cx + dx + r);
        i++
      ) {
        const p = max(0, abs(i - cx) - dx),
          k = i + j * columns
        const v = 1 - (p * p + q * q) / (r * r)
        if (v > 0) {
          dst[k] = max(dst[k], w * v * v)
        }
      }
    }
  }
  for (const [x, z, r] of paths) {
    stamp(wear, x, z, r + 0.53, 255)
  }
  for (const w of walls) {
    const x = (w.minX + w.maxX) * 0.5,
      z = (w.minZ + w.maxZ) * 0.5
    const dx = (w.maxX - w.minX) * 0.5,
      dz = (w.maxZ - w.minZ) * 0.5
    stamp(occlusion, x, z, 0.68, 95, dx, dz)
    stamp(occlusion, x, z, 0.21, 147, dx, dz)
    if (dx < 0.32 && dz < 0.32) {
      stamp(occlusion, x, z, 2.5, 73)
    }
  }
  stamp(occlusion, -5, 0.74, 0.42, 132, 1.61, 0.75)
  for (const z of [4.04, 6.36]) {
    stamp(occlusion, 11.5, z, 0.43, 112, 0.25, 0.19)
  }
  const randoms = Float32Array.from({ length: 65536 }, () => random() - 0.5)
  function noise(x: number, y: number) {
    const i = floor(x),
      j = floor(y),
      k = i + j * 257
    let u = x - i,
      v = y - j
    u = u * u * (3 - 2 * u)
    v = v * v * (3 - 2 * v)
    return (
      (1 - v) * ((1 - u) * randoms[k & 65535] + u * randoms[(k + 1) & 65535]) +
      v *
        ((1 - u) * randoms[(k + 257) & 65535] + u * randoms[(k + 258) & 65535])
    )
  }
  for (let j = 0; j < height; j++) {
    const bank = shore(j / scale - 11)
    for (let i = 0; i < width; i++) {
      const k = i + j * width
      const broad = noise(i / 79, j / 79),
        clump = noise(i / 17, j / 17),
        fine = noise(i / 4, j / 4)
      const pocket = clump + 0.64 * broad + 0.52 * fine
      const roughness = random() - 0.5
      const edge = pocket * 0.29 + 0.21 * roughness
      const inland = min((width - i) / scale, j / scale, (height - j) / scale)
      const bankSand = sat(max(
        (1.31 + bank - (i / scale - 14)) * 1.18,
        (0.72 - inland) * 1.65 + 0.42 * broad + 0.22 * clump
      ) + edge)
      const path = wear[k] / 255
      const approach =
        sat((i / scale - 20) * 0.55) *
        sat((28 - i / scale) * 0.65) *
        sat(1 - abs(j / scale - 16.2) * 0.87)
      const dirt = max(
        0.48 * approach * sat(0.77 + edge * 1.9),
        bankSand,
        sat((path - 0.18 + edge) * 3.75)
      )
      const shade = 1 - occlusion[k] / 255
      const pine = occlusion[k] / 255
      const turf = 1 - max(dirt, sat(-2.3 * pocket - 1.2), sat(pine * 3 - 1))
      cover[k] = turf
      density[k] = sat(0.54 + pocket * 0.62)
      const green = 20 * broad + 22 * clump + 29 * fine + 35 * roughness
      const straw = 33 * noise(i / 42 + 50, j / 44)
      // Fine, paler wear down the tread with darker, broken shoulders.
      const dry =
        28 * path +
        19 * bankSand +
        18 * broad +
        20 * clump +
        26 * fine +
        42 * roughness
      const light = shade * (1 - 0.16 * (1 - turf) * turf * 4)
      data[4 * k] =
        light * ((95 + green + straw) * turf + (157 + dry) * (1 - turf))
      data[4 * k + 1] =
        light * ((119 + green + straw * 0.3) * turf + (122 + dry) * (1 - turf))
      data[4 * k + 2] =
        light * ((55 + green * 0.69) * turf + (89 + dry * 0.88) * (1 - turf))
      data[4 * k + 3] = 255 * turf
    }
  }
  // Root occlusion is separate from the permanent terrain. Grass, flowers
  // and trail gravel keep their positions when an individual tree moves.
  const rootScale = scale / 2
  const shade = new Uint8Array(count / 4)
  const roots = new T.DataTexture(shade, width / 2, height / 2, T.RedFormat)
  roots.magFilter = roots.minFilter = T.LinearFilter
  function shadeTrees(bounds: Wall[]) {
    shade.fill(0)
    for (const w of bounds) {
      const x = 0.5 * (w.minX + w.maxX),
        z = 0.5 * (w.minZ + w.maxZ)
      const r = 0.5 * (w.maxX - w.minX)
      stamp(shade, x, z, 0.68, 95, r, r, rootScale)
      stamp(shade, x, z, 0.21, 147, r, r, rootScale)
      stamp(shade, x, z, 2.5, 73, 0, 0, rootScale)
    }
    roots.needsUpdate = true
  }
  const map = texture(data, width, height)
  map.colorSpace = T.SRGBColorSpace
  map.repeat.set(1 / 44, -1 / 38)
  map.offset.set(14 / 44, 11 / 38)
  const detail = detailTexture()
  const m = new T.MeshLambertMaterial({ map })
  m.onBeforeCompile = (shader) => {
    shader.uniforms.harvest = { value: detail }
    shader.uniforms.roots = { value: roots }
    shader.fragmentShader =
      'uniform sampler2D harvest;uniform sampler2D roots;\n' +
      shader.fragmentShader.replace(
        '#include <map_fragment>',
        `
      vec4 s=texture2D(map,vMapUv);
      float root=texture2D(roots,vMapUv).r;
      s.rgb=mix(s.rgb,vec3(.29,.18,.104),s.a*smoothstep(.33,.58,root))*(1.-root);
      vec2 p=vMapUv*vec2(44.,38.);
      vec3 a=texture2D(harvest,p*.31).rgb-.5;
      vec3 b=texture2D(harvest,mat2(1.57,-1.31,1.31,1.57)*p).rgb-.5;
      float grain=mix(a.g,a.r,s.a)*1.43+mix(b.g,b.r,s.a)*.81+b.b*.34;
      diffuseColor.rgb*=s.rgb*max(.24,1.+grain);
    `
      )
  }
  m.addEventListener('dispose', () => {
    roots.dispose()
    detail.dispose()
    map.dispose()
  })
  ground.material = m
  return { cover, density, wear, occlusion, roots, shadeTrees }
}

// One fan per instance. Stagger the tips along an arc, with the dark lower
// part tucked into the turf. The normals cheat towards the sky for soft light.
function blades() {
  const p: number[] = [],
    n: number[] = [],
    c: number[] = [],
    idx: number[] = []
  for (let i = 0; i < 6; i++) {
    const a = i * 2.4,
      x = cos(a),
      z = sin(a),
      h = 0.62 + (0.38 * (i % 4)) / 3
    const lean = 0.24 + 0.093 * i,
      r = 0.057 + 0.04 * (i % 3),
      w = 0.041
    const v = p.length / 3
    for (const [s, t] of [
      [-1, -0.03],
      [1, -0.03],
      [-0.68, 0.55],
      [0.68, 0.55],
      [0, 1],
    ]) {
      const offset = r + t * t * lean + t * 0.17
      p.push(offset * x - s * w * z, t * h, offset * z + s * w * x)
      n.push(0.42 * x, 0.95, 0.42 * z)
      const light = 0.33 + 1.31 * t
      c.push(light * (0.93 + t * 0.21), light, light * 0.91)
    }
    idx.push(v, v + 1, v + 2, v + 1, v + 3, v + 2, v + 2, v + 3, v + 4)
  }
  const g = new T.BufferGeometry()
  for (const [name, arr] of Object.entries({
    position: p,
    normal: n,
    color: c,
  })) {
    g.setAttribute(name, new T.Float32BufferAttribute(arr, 3))
  }
  g.setIndex(idx)
  return g
}

function daisy() {
  const p: number[] = [],
    c: number[] = []
  function triangle(tint: number, ...values: number[]) {
    p.push(...values)
    const { r, g, b } = new T.Color(tint)
    for (let i = 0; i < 3; i++) {
      c.push(r, g, b)
    }
  }
  triangle(0x647637, -0.012, 0, 0, 0.012, 0, 0, 0.128, 1, 0)
  triangle(0x839343, -0.012, 0, 0, 0.128, 1, 0, 0.112, 1, 0)
  triangle(0x8da542, 0.04, 0.45, 0, 0.09, 0.59, 0.04, -0.17, 0.67, 0.12)
  for (let i = 0; i < 8; i++) {
    const a = (i * tau) / 8,
      x = cos(a),
      z = sin(a)
    const u = 0.12 + x * 0.041,
      v = z * 0.041
    triangle(
      0xffbc31,
      0.12,
      1.045,
      0,
      u,
      1,
      v,
      0.12 + 0.041 * cos(a + tau / 8),
      1,
      0.041 * sin(a + tau / 8)
    )
    triangle(
      0xfff4d8,
      0.12,
      0.99,
      0,
      0.12 + 0.125 * x - z * 0.035,
      1.02 + 0.07 * x,
      0.125 * z + x * 0.035,
      0.12 + 0.125 * x + z * 0.035,
      1.02 + 0.07 * x,
      0.125 * z - x * 0.035
    )
  }
  const g = new T.BufferGeometry()
  g.setAttribute('position', new T.Float32BufferAttribute(p, 3))
  g.setAttribute('color', new T.Float32BufferAttribute(c, 3))
  g.computeVertexNormals()
  return g
}

export function addField(
  scene: T.Scene,
  ground: T.Mesh,
  tracks: number[][],
  walls: Wall[]
) {
  const { cover, density, wear, occlusion, roots, shadeTrees } = terrain(
    ground,
    tracks,
    walls
  )
  const random = seedRandom(),
    time = { value: 0 }
  const live = new T.MeshLambertMaterial({
    vertexColors: true,
    side: T.DoubleSide,
  })
  live.onBeforeCompile = (shader) => {
    shader.uniforms.roots = { value: roots }
    shader.uniforms.fieldTime = time
    shader.vertexShader =
      'uniform float fieldTime;uniform sampler2D roots;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `
      #include <begin_vertex>
      vec2 patchPos=instanceMatrix[3].xz;
      float root=texture2D(roots,(patchPos+vec2(14.,11.))/vec2(44.,38.)).r;
      transformed*=1.-smoothstep(.33,.57,root);
      vColor.rgb*=1.-root;
      float sway=sin(1.8*fieldTime+dot(patchPos,vec2(1.9,1.25)));
      transformed.x += .11*position.y*position.y*sway;
      transformed *= 1.-smoothstep(10.,16.,distance(patchPos,cameraPosition.xz));
    `
      )
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <normal_fragment_begin>',
      '#include <normal_fragment_begin>\nnormal*=faceDirection;'
    )
  }
  // Keep dense blades close to the player. Each 6m tile can be culled independently.
  const fan = blades()
  const grass = Array.from(
    { length: 49 },
    () => new T.InstancedMesh(fan, live, 2400)
  )
  const flowers = new T.InstancedMesh(daisy(), live, 900)
  const gravel = new T.InstancedMesh(
    new T.IcosahedronGeometry(1, 0),
    new T.MeshLambertMaterial(),
    4500
  )
  const transform = new T.Object3D(),
    color = new T.Color()
  for (const m of [...grass, flowers, gravel]) {
    m.count = 0
    m.receiveShadow = true
    scene.add(m)
  }
  function place(
    m: T.InstancedMesh,
    x: number,
    z: number,
    w: number,
    h: number,
    d: number,
    tint?: T.Color
  ) {
    if (m.count >= m.instanceMatrix.count) {
      return
    }
    transform.position.set(x, 0, z)
    transform.rotation.y = random() * tau
    transform.scale.set(w, h, d)
    transform.updateMatrix()
    if (tint) {
      m.setColorAt(m.count, tint)
    }
    m.setMatrixAt(m.count++, transform.matrix)
  }
  function busy(x: number, z: number) {
    return (
      (z < 0.25 && z > -6.3 && x > -8.9 && x < 9.3) ||
      (abs(x + 5) < 1.72 && z < 1.66 && z > 0) ||
      (x < -9.45 && abs(z - 6) < 1.32)
    )
  }
  for (let i = 0; i < 102000; i++) {
    const x = random() * 40.9 - 11,
      z = random() * 37.8 - 10.9
    const k = sample(x, z),
      growth = density[k]
    if (
      cover[k] < 0.3 ||
      x < shore(z) + 0.25 ||
      busy(x, z) ||
      random() > growth * 1.34 + 0.08
    ) {
      continue
    }
    let clear = x > 7 && x < 13.5 ? sat((abs(z - 5.2) - 0.7) * 1.52) : 1
    for (const [u, v] of pads) {
      clear = min(clear, sat(max(abs(u - x) - 1.22, abs(v - z) - 1.82) * 1.9))
    }
    const h =
      (0.086 + growth * growth * 0.23) * (0.61 + 0.72 * random()) * cover[k]
    const light = (0.7 + 0.53 * random()) * (1 - occlusion[k] / 255)
    const straw = (1 - growth) * 0.17 + (random() > 0.9 ? 0.16 : 0)
    color.setRGB(
      (0.117 + straw) * light,
      (0.218 + straw * 0.66) * light,
      (0.034 + 0.28 * straw) * light
    )
    const tile = grass[floor((x + 11) / 6) + 7 * floor((z + 11) / 6)]
    place(tile, x, z, h, h * (0.19 + 0.81 * clear), h, color)
    if (growth < 0.62 || clear < 1 || random() > 0.0085) {
      continue
    }
    for (let j = 0; j < 5; j++) {
      const u = x + random() * 0.65 - 0.325,
        v = z + random() * 0.65 - 0.325
      if (u >= 30 || v <= -11 || v >= 27 || cover[sample(u, v)] < 0.8 || busy(u, v)) {
        continue
      }
      const s = 0.19 + 0.12 * random()
      place(flowers, u, v, s, s, s)
    }
  }
  for (const [u, v, r] of tracks) {
    for (let j = 0; j < 31; j++) {
      const a = random() * tau,
        t = (r + 0.35) * Math.sqrt(random())
      const x = u + t * cos(a),
        z = v + t * sin(a),
        k = sample(x, z)
      if (busy(x, z) || x < shore(z) + 0.12 || wear[k] < 3) {
        continue
      }
      const size = 0.009 + random() ** 3 * (wear[k] > 135 ? 0.018 : 0.049)
      color
        .setHex(random() > 0.53 ? 0xac967c : 0xe0c9ab)
        .multiplyScalar(0.58 + 0.53 * random())
      place(gravel, x, z, size, size * 0.43, size * 0.68, color)
    }
  }
  // Keep the future portal gap clear without reshuffling the seeded field.
  const flowerMatrix = new T.Matrix4()
  let keptFlowers = 0
  for (let i = 0; i < flowers.count; i++) {
    flowers.getMatrixAt(i, flowerMatrix)
    const x = flowerMatrix.elements[12], z = flowerMatrix.elements[14]
    if (x > 7 && x < 15 && z > 6.35 && z < 13.65) continue
    if (keptFlowers !== i) flowers.setMatrixAt(keptFlowers, flowerMatrix)
    keptFlowers++
  }
  flowers.count = keptFlowers
  function tick(seconds: number, camera: T.Camera) {
    time.value = seconds
    for (let i = 0; i < grass.length; i++) {
      const dx = camera.position.x - ((i % 7) * 6 - 8),
        dz = camera.position.z - (floor(i / 7) * 6 - 8)
      grass[i].visible = dx * dx + dz * dz < 21 * 21
    }
  }
  return { tick, shadeTrees }
}

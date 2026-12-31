import * as T from 'three'
import { plantBatch, type Tree, treeRandom } from './forest'
import { pads, seedRandom, shore } from './world'

const { sin, cos, PI } = Math
const turn = PI * 2

// A folded blade. The same profile makes narrow sedges, broad woodland
// leaves and a small, open cup of petals on a water lily.
function blade() {
  const geo = new T.BufferGeometry()
  geo.setAttribute(
    'position',
    new T.Float32BufferAttribute(
      [
        0, 0, 0, -0.42, 0.55, 0.2, 0, 0.62, 0.16, 0.42, 0.55, 0.2, -0.48, 0.9,
        0.56, 0, 1, 0.51, 0.48, 0.9, 0.56, 0, 0.78, 1,
      ],
      3
    )
  )
  geo.setIndex([
    0, 1, 2, 0, 2, 3, 1, 4, 5, 1, 5, 2, 2, 5, 6, 2, 6, 3, 4, 7, 5, 5, 7, 6,
  ])
  geo.computeVertexNormals()
  return geo
}

export function addUnderstory(scene: T.Scene, paths: T.Vector3[]) {
  const random = seedRandom()
  const pick = (palette: number[]) =>
    palette[Math.floor(random() * palette.length)]
  const clock = { value: 0 }
  const parts = new Map<
    T.BufferGeometry,
    { matrix: T.Matrix4; tint: T.Color }[]
  >()
  const form = new T.Object3D()
  const leaf = blade()
  const lily = new T.CylinderGeometry(1, 1, 1, 36, 1, false, 0.2, turn - 0.4)
  const padPoints = lily.attributes.position
  for (let i = 0; i < padPoints.count; i++) {
    const x = padPoints.getX(i),
      z = padPoints.getZ(i)
    padPoints.setY(
      i,
      padPoints.getY(i) + 0.31 * sin(11 * x + 2 * z) * sin(9 * z)
    )
  }
  const reeds = new T.BufferGeometry()
  const vertices: number[] = [],
    triangles: number[] = []
  for (let i = 0; i <= 9; i++) {
    const t = i / 9
    const r = 0.26 * (1 - t * t)
    const z = t * t
    const y = t * (1.84 - t)
    vertices.push(-r, y, z, 0, y + 0.02 * t, z - 0.025 * t, r, y, z)
    if (i) {
      const j = i * 3
      triangles.push(
        j - 3,
        j,
        j - 2,
        j - 2,
        j,
        j + 1,
        j - 1,
        j - 2,
        j + 1,
        j - 1,
        j + 1,
        j + 2
      )
    }
  }
  reeds.setAttribute('position', new T.Float32BufferAttribute(vertices, 3))
  reeds.setIndex(triangles)
  reeds.computeVertexNormals()
  const stem = new T.CylinderGeometry(0.94, 1, 1, 7)
  const crown = new T.IcosahedronGeometry(1)
  function put(
    geo: T.BufferGeometry,
    color: number,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    yaw = 0,
    pitch = 0
  ) {
    form.position.set(x, y, z)
    form.scale.set(w, h, d)
    form.rotation.set(pitch, yaw, 0, 'YXZ')
    form.updateMatrix()
    const group = parts.get(geo) ?? []
    if (!parts.has(geo)) {
      parts.set(geo, group)
    }
    group.push({ matrix: form.matrix.clone(), tint: new T.Color(color) })
  }
  function rosette(
    x: number,
    y: number,
    z: number,
    r: number,
    h: number,
    colors: number[],
    n = 9,
    shape = leaf
  ) {
    const a = random() * turn
    for (let i = 0; i < n; i++) {
      const f = (i + random()) / n
      put(
        shape,
        pick(colors),
        x,
        y,
        z,
        r * (0.16 + 0.12 * random()),
        h * (0.6 + 0.5 * f),
        r * (1.08 - 0.75 * f),
        a + i * 2.4
      )
    }
  }
  const sedge = [0x8da839, 0xa9bd4e, 0x537f3b, 0x75972a]
  const moss = [0x4a803d, 0x72993b, 0x346c40, 0x94b343]
  const ferns = [0x548c42, 0x6a9c37, 0x81a83e, 0x97b742]
  const petals = [0xffe2ce, 0xfff4db, 0xffb69f]
  // Stagger the bank in pockets rather than lining the entire shore.
  // The open slip either side of the pier is reserved for the canoe.
  for (const center of [
    -9, -5.4, -2.8, 1.8, 3.15, 10.8, 12, 16.1, 20.2, 23.8, 25.1,
  ]) {
    for (let i = 0; i < 9; i++) {
      const z = center + random() * 1.55 - 0.78,
        x = shore(z) - 0.4 - random() * 0.63
      const h = 0.56 + random() * 0.53
      rosette(x, -0.31, z, 0.26, h, sedge, 7, reeds)
      if (i % 2) {
        continue
      }
      // Keep each seed head on the centre line of the leaning stem.
      const a = random() * turn,
        lean = random() * 0.21
      for (const [from, to, r, color] of [
        [0, h, 0.007, 0x86913d],
        [h - 0.1, h + 0.09, 0.021, 0x763c20],
        [h + 0.09, h + 0.15, 0.006, 0xddb656],
      ]) {
        const m = (from + to) * 0.5
        put(
          stem,
          color,
          x + m * sin(lean) * sin(a),
          -0.3 + m * cos(lean),
          z + m * sin(lean) * cos(a),
          r,
          to - from,
          r,
          a,
          lean
        )
      }
    }
    for (let i = 0; i < 4; i++) {
      const z = center + 0.45 * cos(i * 1.7),
        x = shore(z) - 1.28 - 0.46 * sin(i * 1.7)
      const r = 0.14 + 0.05 * random()
      put(
        lily,
        i % 2 ? 0x438949 : 0x599250,
        x,
        -0.212,
        z,
        r,
        0.008,
        r * 0.89,
        random() * turn
      )
      if (i === 1 || i === 3) {
        rosette(x, -0.201, z, 0.1, 0.077, petals, 8)
        put(crown, 0xffba32, x, -0.158, z, 0.04, 0.033, 0.04)
      }
    }
  }

  const clear = (x: number, z: number) =>
    x > shore(z) + 0.51 &&
    x < 29 &&
    z > -10.8 &&
    z < 26.7 &&
    !(x < 9.52 && x > -9.2 && z > -6.7 && z < 1.2) &&
    !(x > 6 && x < 14.2 && Math.abs(z - 5.2) < 2.22) &&
    !(x < -8 && Math.abs(z - 6) < 2.14) &&
    !pads.some(([a, b]) => Math.abs(a - x) < 1.76 && Math.abs(b - z) < 2.18) &&
    !paths.some((p) => (x - p.x) ** 2 + (z - p.z) ** 2 < 2.15)
  const trees: Tree[] = []
  // Small spikes of wild lupine pick out the woodland margin.
  for (const [x, z] of [
    [-9.4, 3.1],
    [-9.85, 8.9],
    [-8.5, 13.6],
    [-7.3, 16.6],
    [-4.7, 19.6],
    [0.7, 15.9],
    [4.9, 16.4],
    [9.9, 9.5],
    [11.8, 2.45],
    [13.9, 9.4],
    [0.25, 1.65],
    [-7.7, 1.8],
    [8.4, 1.32],
  ]) {
    const base = pick([0x7062cb, 0x9070d6, 0xaa598b])
    for (let i = 0; i < 16; i++) {
      const r = random() * 0.86,
        u = x + cos(i * 2.4) * r,
        v = z + sin(i * 2.4) * r
      if (!clear(u, v)) {
        continue
      }
      const h = 0.31 + random() * 0.39
      rosette(u, -0.016, v, 0.24, h * 0.53, ferns, 6)
      if (i % 3 === 0) {
        continue
      }
      put(stem, 0x709334, u, h * 0.5, v, 0.004, h, 0.004)
      // Blossoms spiral up a tapering stem, with lighter closed buds at its tip.
      for (let j = 0; j < 28; j++) {
        const t = j / 27
        const s = h * (0.033 - 0.017 * t)
        const a = i + j * 2.4
        const d = s * (1.44 - t * 0.6)
        const color =
          t > 0.94 ? 0xf1cde5 : t > 0.72 || j % 5 === 0 ? 0xbea0f2 : base
        put(
          crown,
          color,
          u + d * sin(a),
          h * (0.54 + 0.46 * t),
          v + d * cos(a),
          s,
          s * 1.6,
          s * 0.93,
          a,
          0.72 - t * 0.48
        )
      }
    }
  }

  let leafMaterial: T.Material | undefined
  for (const [geo, items] of parts) {
    const position = geo.getAttribute('position')
    const colors: number[] = []
    for (let i = 0; i < position.count; i++) {
      const y = position.getY(i)
      const k =
        geo === stem
          ? 1
          : geo === lily
            ? 0.74 + 0.47 * y
            : geo === crown
              ? 0.79 + 0.34 * y
              : 0.32 + 0.93 * y
      colors.push(k, k, k + 0.04 * (1 - y))
    }
    geo.setAttribute('color', new T.Float32BufferAttribute(colors, 3))
    const mat = new T.MeshLambertMaterial({
      vertexColors: true,
      side: geo === leaf || geo === reeds ? T.DoubleSide : T.FrontSide,
    })
    if (geo === leaf || geo === reeds) {
      mat.onBeforeCompile = (shader) => {
        shader.uniforms.uBreeze = clock
        shader.vertexShader =
          'uniform float uBreeze;\n' +
          shader.vertexShader.replace(
            '#include <project_vertex>',
            `
          vec4 mvPosition = instanceMatrix * vec4(transformed,1.);
          float wind = sin(uBreeze*1.6 + dot(mvPosition.xz,vec2(.79,.41)));
          mvPosition.x += wind * .053 * position.y * length(instanceMatrix[1].xyz);
          mvPosition = modelViewMatrix * mvPosition;
          gl_Position = projectionMatrix * mvPosition;
        `
          )
      }
    }
    if (geo === leaf) {
      leafMaterial = mat
    }
    const batch = new T.InstancedMesh(geo, mat, items.length)
    batch.name =
      geo === lily
        ? 'Lily pads'
        : geo === reeds
          ? 'Reed blades'
          : geo === leaf
            ? 'Woodland and marsh foliage'
            : geo === stem
              ? 'Reeds and stalks'
              : 'Lupines and lily blooms'
    items.forEach(({ matrix, tint }, i) => {
      batch.setMatrixAt(i, matrix)
      batch.setColorAt(i, tint)
    })
    batch.receiveShadow = true
    batch.castShadow = geo === crown
    scene.add(batch)
  }
  // Only the brush rooted at tree bases changes when a stand is edited.
  if (!leafMaterial) {
    throw new Error('Missing understory leaf material')
  }
  const tufts = plantBatch(scene, leaf, leafMaterial, false)
  const tint = new T.Color()
  function plant(planted: Tree[]) {
    trees.length = 0
    for (const { x, z, h: height } of planted) {
      if (!clear(x, z)) {
        continue
      }
      if (height < 4.5) continue
      const random = treeRandom(height)
      const a = random() * turn
      for (let j = 0; j < 4; j++) {
        const b = a + 2.4 * j,
          r = 0.27 + 0.57 * random(),
          u = x + cos(b) * r,
          v = z + sin(b) * r
        if (!clear(u, v)) {
          continue
        }
        const h = 0.18 + 0.31 * random()
        if (j < 2) {
          trees.push({
            x: u,
            z: v,
            h: 1.38 * h,
            deciduous: true,
            shrub: moss[Math.floor(random() * moss.length)],
          })
          trees.push({
            x: u + 0.17,
            z: v - 0.18,
            h,
            deciduous: true,
            shrub: moss[Math.floor(random() * moss.length)],
          })
        } else {
          const tilt = random() * turn
          for (let j = 0; j < 9; j++) {
            const f = (j + random()) / 9
            form.position.set(u, -0.025, v)
            form.scale.set(
              h * 0.9 * (0.16 + 0.12 * random()),
              h * (0.6 + 0.5 * f),
              h * 0.9 * (1.08 - 0.75 * f)
            )
            form.rotation.set(0, tilt + j * 2.4, 0, 'YXZ')
            form.updateMatrix()
            tufts.put(
              form.matrix,
              tint.setHex(ferns[Math.floor(random() * ferns.length)])
            )
          }
        }
      }
      if (random() < 0.43) {
        const u = x + 0.33 * sin(a),
          v = z + 0.33 * cos(a)
        if (clear(u, v)) {
          trees.push({
            x: u,
            z: v,
            h: 0.67 + 0.42 * random(),
            deciduous: false,
          })
        }
      }
    }
    tufts.finish()
    return planted.concat(trees)
  }
  return {
    plant,
    tick(time: number) {
      clock.value = time
    },
  }
}

import * as T from 'three'
import { addLake } from '@src/lib/playground/lake'
import { pads, seedRandom, shore, type Wall } from '@src/lib/playground/world'

const tau = Math.PI * 2
const { sin, cos } = Math

// Batch the many small handmade landscape pieces by geometry.
function scenery(scene: T.Object3D) {
  const transform = new T.Object3D()
  const palette = new Map<
    T.BufferGeometry,
    { matrix: T.Matrix4; color: T.Color }[]
  >()
  const box = new T.BoxGeometry()
  const rock = new T.IcosahedronGeometry(1)
  const pine = new T.ConeGeometry(1, 1, 8)
  const trunk = new T.CylinderGeometry(0.82, 1, 1, 7)
  const leaf = new T.ConeGeometry(1, 1, 3)
  const puff = new T.IcosahedronGeometry(1, 0)
  const mesh = (
    shape: T.BufferGeometry,
    color: string,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    ry = 0,
    rz = 0,
    rx = 0
  ) => {
    transform.position.set(x, y, z)
    transform.rotation.set(rx, ry, rz, 'YXZ')
    transform.scale.set(w, h, d)
    transform.updateMatrix()
    let batch = palette.get(shape)
    if (!batch) {
      batch = []
      palette.set(shape, batch)
    }
    batch.push({ matrix: transform.matrix.clone(), color: new T.Color(color) })
  }
  function finish() {
    for (const [shape, items] of palette) {
      const material = new T.MeshLambertMaterial({ flatShading: true })
      const all = new T.InstancedMesh(shape, material, items.length)
      items.forEach(({ matrix, color }, i) => {
        all.setMatrixAt(i, matrix)
        all.setColorAt(i, color)
      })
      all.castShadow = shape !== puff && shape !== leaf
      all.receiveShadow = shape !== puff
      scene.add(all)
    }
  }
  return { mesh, box, rock, pine, trunk, leaf, puff, finish }
}

function addCanoe(scene: T.Scene) {
  const canoe = new T.Group()
  canoe.name = 'Dockside canoe'
  canoe.position.set(-16, 0, 8.35)
  const { mesh, box, finish } = scenery(canoe)
  for (let i = -11; i <= 11; i++) {
    const f = i / 12,
      w = 0.55 * (1 - f * f)
    const x = i * 0.19
    mesh(box, '#94432e', x, -0.16 + 0.08 * f * f, 0, 0.21, 0.22, w * 2)
    if (i % 5 === 0) mesh(box, '#ffc381', x, 0.04, 0, 0.23, 0.08, w * 2)
    for (const s of [-1, 1]) {
      mesh(
        box,
        '#d3502e',
        x,
        -0.02 + 0.21 * f * f,
        s * w,
        0.24,
        0.32,
        0.065,
        s * f * 0.47
      )
      mesh(
        box,
        '#ffca7d',
        x,
        0.15 + 0.21 * f * f,
        s * w,
        0.24,
        0.04,
        0.09,
        s * f * 0.47
      )
    }
  }
  finish()
  scene.add(canoe)
}

export function addGrove(scene: T.Scene, walls: Wall[]) {
  const random = seedRandom()
  const choose = (colors: string[]) =>
    colors[Math.floor(random() * colors.length)]
  const { mesh, box, rock, pine, trunk, leaf, puff, finish } = scenery(scene)
  const lake = addLake(scene)
  scene.fog = new T.FogExp2('#ffebca', 0.013)
  const light = new T.DirectionalLight('#ffe5c1', 2.2)
  light.position.set(-21, 23, 9)
  light.castShadow = true
  light.shadow.mapSize.set(2048, 2048)
  Object.assign(light.shadow.camera, {
    left: -23,
    right: 23,
    top: 23,
    bottom: -23,
    near: 0.4,
    far: 75,
  })
  light.shadow.normalBias = 0.025
  light.shadow.bias = -0.00028
  light.shadow.radius = 2
  scene.add(light, new T.HemisphereLight('#cde9ff', '#ddc5a5', 1.74))

  const edges = new T.Shape()
  for (let z = -11; z <= 27; z += 0.25) {
    const x = shore(z)
    if (z === -11) edges.moveTo(x, -z)
    else edges.lineTo(x, -z)
    mesh(
      rock,
      choose(['#ac9372', '#9c8e77', '#ccae88']),
      x,
      -0.3,
      z,
      0.32 + random() * 0.65,
      0.35,
      0.54,
      random() * tau
    )
    if (random() > 0.5 && (z < 4.5 || z > 7.5)) {
      for (let b = 0; b < 7; b++) {
        const h = 0.3 + random() * 0.72
        mesh(
          leaf,
          '#96aa45',
          x - 0.38 + random() * 0.44,
          h / 2 - 0.17,
          z + random() * 0.34,
          0.054,
          h,
          0.05,
          b,
          0.26
        )
      }
      mesh(trunk, '#588447', x - 1.05 - random(), -0.22, z, 0.18, 0.03, 0.16)
    }
  }
  edges.lineTo(30, -27)
  edges.lineTo(30, 11)
  const ground = new T.Mesh(
    new T.ShapeGeometry(edges),
    new T.MeshLambertMaterial({ color: '#92ad4d' })
  )
  ground.rotation.x = -Math.PI / 2
  ground.receiveShadow = true
  scene.add(ground)
  mesh(box, '#897d5a', 8, -0.28, 8, 34, 0.48, 37)

  const pathPoints: T.Vector3[] = []
  function path(points: number[][], width: number) {
    const curve = new T.CatmullRomCurve3(
      points.map(([x, z]) => new T.Vector3(x, 0, z))
    )
    const list = curve.getSpacedPoints(Math.ceil(curve.getLength() * 2))
    const vertices: number[] = []
    const indices: number[] = []
    for (const [i, pt] of list.entries()) {
      const normal = curve
        .getTangentAt(i / (list.length - 1))
        .cross(new T.Vector3(0, 1, 0))
      pathPoints.push(pt)
      for (const side of [-1, 1]) {
        const p = pt
          .clone()
          .addScaledVector(normal, (width + random() * 0.19) * side)
        vertices.push(p.x, 0.007, p.z)
        if (random() < 0.7)
          mesh(rock, '#c59960', p.x, 0.004, p.z, 0.24, 0.011, 0.2)
        if (random() < 0.25)
          mesh(
            rock,
            choose(['#a68661', '#d4b482']),
            p.x,
            0.012,
            p.z,
            0.06 + random() * 0.06,
            0.05,
            0.07
          )
      }
      if (i) {
        const k = i * 2
        indices.push(k - 2, k - 1, k, k - 1, k + 1, k)
      }
      for (let j = 0; j < 3; j++) {
        const p = pt.clone().addScaledVector(normal, (random() * 2 - 1) * width)
        const s = 0.02 + 0.13 * random()
        mesh(
          rock,
          choose(['#bf925b', '#dbae74', '#ba8d5a']),
          p.x,
          0.011,
          p.z,
          s,
          0.01,
          s * 0.46,
          random() * tau
        )
      }
    }
    const geometry = new T.BufferGeometry()
    geometry.setAttribute('position', new T.Float32BufferAttribute(vertices, 3))
    geometry.setIndex(indices)
    geometry.computeVertexNormals()
    const trail = new T.Mesh(
      geometry,
      new T.MeshLambertMaterial({ color: '#c59960', side: T.DoubleSide })
    )
    trail.receiveShadow = true
    scene.add(trail)
  }
  path(
    [
      [-2, 22],
      [-3, 12],
      [-1.6, 7.5],
      [-4.6, 3],
      [-5, -0.3],
    ],
    0.96
  )
  path(
    [
      [-1.6, 7],
      [2, 5.85],
      [5.2, 3.5],
      [5.5, -0.5],
    ],
    0.94
  )
  path(
    [
      [-3.1, 5.1],
      [-7, 6.3],
      [-11.8, 6],
    ],
    0.75
  )

  // Western pier, cleats, rope rails and a small red canoe.
  for (let i = 0; i < 30; i++) {
    mesh(
      box,
      choose(['#a25c35', '#bc7946', '#c4824a']),
      -10.15 - i * 0.33,
      0.025,
      6,
      0.318,
      0.16,
      2.35,
      0,
      0,
      random() * 0.016
    )
  }
  for (const z of [4.85, 7.15]) {
    for (let i = 0; i < 5; i++) {
      const x = -10.55 - i * 2.22
      mesh(trunk, '#6c4836', x, 0.045, z, 0.115, 1.36, 0.115)
      mesh(trunk, '#dfbb7e', x, 0.68, z, 0.119, 0.09, 0.119)
      for (let j = 0; j < 3; j++)
        mesh(trunk, '#cbb789', x, 0.38 + j * 0.052, z, 0.128, 0.04, 0.128)
      if (i < 4)
        for (let j = 0; j < 10; j++)
          mesh(
            box,
            '#cbb789',
            x - 0.111 - j * 0.222,
            0.45 - 0.2 * sin(((j + 0.5) * Math.PI) / 10),
            z,
            0.242,
            0.036,
            0.036,
            0,
            cos((j * Math.PI) / 10) * 0.28
          )
    }
  }
  addCanoe(scene)

  function fir(x: number, z: number, h: number, y = 0, far = false) {
    const r = h * (0.12 + random() * 0.082)
    mesh(trunk, '#684435', x, y + h * 0.28, z, h * 0.029, h * 0.56, h * 0.029)
    const shade = choose([
      '#164c43',
      '#14483c',
      '#276248',
      '#22574a',
      '#204e45',
    ])
    for (let j = 0; j < (far ? 3 : 5); j++) {
      const pct = j / (far ? 2 : 4)
      const w = r * (1 - 0.49 * pct)
      mesh(
        pine,
        j === 0 ? '#153c36' : j === 4 ? '#448058' : shade,
        x,
        y + h * (0.395 + 0.46 * pct),
        z,
        w,
        h * (0.4 - 0.09 * pct),
        w,
        random() * tau
      )
    }
  }
  function tree(x: number, z: number, h: number) {
    mesh(trunk, '#72503a', x, h * 0.29, z, 0.22, h * 0.62, 0.22)
    const gold = random() > 0.55
    for (let i = 0; i < 8; i++) {
      const a = i * 2.4,
        r = 0.25 * h * random()
      const s = h * (0.17 + random() * 0.08)
      const u = x + cos(a) * r,
        v = z + sin(a) * r
      mesh(
        rock,
        choose(
          gold
            ? ['#e69b2c', '#f7bf35', '#eb9827']
            : ['#689443', '#95af39', '#acc347']
        ),
        u,
        h * 0.67 + i * h * 0.039,
        v,
        s,
        s * 1.14,
        s,
        random() * tau
      )
      mesh(
        trunk,
        '#795139',
        (x + u) / 2,
        h * 0.52,
        (z + v) / 2,
        0.075,
        h * 0.47,
        0.075,
        -a,
        (-r / h) * 2
      )
    }
  }
  for (let i = 0; i < 340; i++) {
    const a = random() * tau,
      r = 39 + random() * 23
    const x = cos(a) * r,
      z = sin(a) * r
    mesh(rock, '#406958', x, -1.3, z, 4, 2.6, 4)
    fir(x, z, 4 + random() * 9, 0, true)
    if (i % 8 === 0) {
      const h = 9 + random() * 24
      const shade = choose(['#5e8790', '#628096', '#60868c'])
      const width = 10 + random() * 18
      const tilt = 0.26 * (random() - 0.5)
      mesh(pine, shade, x * 1.5, h * 0.5 - 1, z * 1.5, width, h, 15, a, tilt)
      if (h > 19) {
        const length = h * 0.36
        mesh(
          pine,
          '#e2eae8',
          x * 1.5 - cos(a) * sin(tilt) * length,
          h * 0.5 - 1 + cos(tilt) * length,
          z * 1.5 + sin(a) * sin(tilt) * length,
          width * 0.286,
          h * 0.282,
          15 * 0.286,
          a,
          tilt
        )
      }
    }
    if (i % 17 === 0) {
      const y = 9 + random() * 26
      for (let j = 0; j < 8; j++) {
        const s = 2 + random() * 4
        mesh(
          puff,
          '#fff2dc',
          x * 1.6 + j * 1.6,
          y + random() * 1.6,
          z * 1.6,
          s,
          s * 0.48,
          s * 0.72
        )
      }
    }
  }
  for (let i = 0; i < 160; i++) {
    const x = -9 + random() * 39,
      z = -10 + random() * 36
    if (x < 11 && z < 16 && z > -7.8) continue
    if (x < 1 && z < -7.8 && random() < 0.6) continue
    if (x < 15 && z < 14 && random() < 0.6) continue
    const h = 5 + random() * 8
    if (random() < 0.17) tree(x, z, h * 0.65)
    else fir(x, z, h)
    walls.push({
      minX: x - 0.22,
      maxX: x + 0.22,
      minZ: z - 0.22,
      maxZ: z + 0.22,
    })
  }
  for (const [x, z, h] of [
    [-9.4, -3, 10],
    [-9.8, 10, 8],
    [0.15, -3.6, 10],
    [10.4, 1.35, 10],
    [9.6, 8.8, 8],
    [-6.8, 14.8, 7],
    [1.6, 15.4, 9],
  ]) {
    fir(x, z, h)
    walls.push({
      minX: x - 0.25,
      maxX: x + 0.25,
      minZ: z - 0.25,
      maxZ: z + 0.25,
    })
  }
  tree(1.2, -1.7, 6.6)
  walls.push({ minX: 1, maxX: 1.4, minZ: -1.9, maxZ: -1.5 })
  for (let i = 0; i < 3850; i++) {
    const x = random() * 31 - 11,
      z = random() * 28 - 8
    if (
      x < shore(z) ||
      pads.some(([u, v]) => Math.abs(u - x) < 1.25 && Math.abs(v - z) < 1.86) ||
      (z < 1.15 && z > -6.7 && x > -9 && x < 9.7) ||
      pathPoints.some((p) => (p.x - x) ** 2 + (p.z - z) ** 2 < 1.12)
    )
      continue
    if (random() < 0.1)
      mesh(
        rock,
        choose(['#97a140', '#adad48', '#879a44']),
        x,
        -0.016,
        z,
        0.62,
        0.021,
        0.37,
        random() * tau
      )
    const h = 0.06 + random() ** 2 * 0.23
    const shade = choose([
      '#6b933b',
      '#72953c',
      '#9eb745',
      '#a9b63c',
      '#b6c64b',
    ])
    for (let b = -1; b < 2; b++) {
      mesh(
        leaf,
        shade,
        x + b * 0.035,
        h * 0.39,
        z + random() * 0.07,
        0.026,
        h,
        0.023,
        random() * tau,
        b * 0.39
      )
    }
    if (i % 15 === 0) {
      const tint = choose([
        '#ffd754',
        '#fffcdb',
        '#f8f7ca',
        '#ff7734',
        '#ffa337',
        '#ae87f4',
      ])
      for (let j = 0; j < 3; j++) {
        const a = x + random() * 0.23,
          b = z + random() * 0.2,
          f = h + 0.08 + random() * 0.1
        mesh(trunk, '#558034', a, f * 0.5, b, 0.01, f, 0.01)
        mesh(rock, tint, a, f, b, 0.055, 0.038, 0.054)
        mesh(rock, '#ffbd41', a, f + 0.024, b, 0.026, 0.022, 0.03)
      }
    }
    if (i % 28 === 0 && (x > 10 || x < -8.6 || z > 14 || z < -7 || z < 2)) {
      const s = random() * 0.52 + 0.15
      mesh(
        rock,
        choose(['#697f3b', '#678b39', '#4f7939', '#879c3a', '#8d8671']),
        x,
        s * 0.19,
        z,
        s * 1.2,
        s,
        s,
        random() * tau
      )
    }
  }
  finish()
  const hearth = new T.PointLight('#ff9f54', 5, 4)
  hearth.position.set(-5, 0.95, -4.48)
  scene.add(hearth)
  return (time: number, camera: T.Camera) => {
    hearth.intensity =
      5 + 0.48 * Math.sin(17 * time) + 0.65 * Math.sin(8 * time)
    lake(time, camera)
  }
}

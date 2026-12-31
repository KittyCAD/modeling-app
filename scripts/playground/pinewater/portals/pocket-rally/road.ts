import {
  BoxGeometry,
  ExtrudeGeometry,
  type BufferGeometry,
  Shape, ShapeGeometry, CatmullRomCurve3, TubeGeometry, Vector3, SphereGeometry,
  CylinderGeometry,
  DirectionalLight,
  DodecahedronGeometry,
  Fog,
  Group,
  HemisphereLight,
  InstancedMesh,
  Mesh,
  Material,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Object3D,
  PerspectiveCamera,
  Scene,
  TorusGeometry,
  WebGLRenderer,
} from 'three'
import type { Race, Track } from './race'

const laneWidth = 2.85
const gap = 11
const laneX = (lane: number) => (lane - 1) * laneWidth

function release(root: Object3D) {
  const geometries = new Set<BufferGeometry>()
  const materials = new Set<Material>()
  root.traverse((obj) => {
    if (obj instanceof InstancedMesh) obj.dispose()
    if (!(obj instanceof Mesh)) return
    geometries.add(obj.geometry)
    for (const material of obj.material instanceof Material
      ? [obj.material]
      : obj.material)
      materials.add(material)
  })
  for (const geometry of geometries) geometry.dispose()
  for (const material of materials) material.dispose()
}

export function createRoad(
  canvas: HTMLCanvasElement,
  car: Group,
  track: Track
) {
  const renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true })
  const scene = new Scene()
  scene.fog = new Fog(0xffaf86, 22, 104)
  const camera = new PerspectiveCamera(54, 1, 0.85, 145)
  const light = new DirectionalLight(0xffefd7, 2.7)
  light.position.set(-5, 9, 5)
  const rim = new DirectionalLight(0xffac7b, 2.2)
  rim.position.set(1, 2, -6)
  scene.add(car, light, rim, new HemisphereLight(0xffefff, 0xcd97a1, 1.8))
  const road = new Group()
  scene.add(road)
  const cube = new BoxGeometry()
  const paint = new Map<number, MeshStandardMaterial>()
  function color(hex: number) {
    let mat = paint.get(hex)
    if (!mat) {
      mat = new MeshStandardMaterial({ color: hex, flatShading: true })
      paint.set(hex, mat)
    }
    return mat
  }
  function block(
    parent: Object3D,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    hex: number
  ) {
    const box = new Mesh(cube, color(hex))
    box.scale.set(w, h, d)
    box.position.set(x, y, z)
    parent.add(box)
    return box
  }
  const asphalt = 0x302d46,
    ivory = 0xffeed3,
    red = 0xf23632
  block(scene, 0, -0.17, -52, 240, 0.22, 140, 0xe58757)
  block(scene, 0, -0.1, -52, 9, 0.2, 140, asphalt)
  for (const side of [-1, 1]) {
    block(scene, side * 4.06, 0.009, -52, 0.09, 0.018, 140, ivory)

  }

  // Recycle a short stretch of scenery as the car advances.
  const instance = new Object3D()
  function repeat(
    count: number,
    hex: number,
    place: (i: number, node: Object3D) => void,
    geometry: BufferGeometry = cube
  ) {
    const mesh = new InstancedMesh(geometry, color(hex), count)
    for (let i = 0; i < count; i++) {
      instance.rotation.set(0, 0, 0)
      place(i, instance)
      instance.updateMatrix()
      mesh.setMatrixAt(i, instance.matrix)
    }
    road.add(mesh)
  }
  for (const side of [-1, 1]) {
    // Adjacent curb segments share an edge instead of overlapping layers.
    for (const hex of [red, ivory]) repeat(56, hex, (i, n) => {
      n.scale.set(0.34, 0.06, 1.5)
      n.position.set(side * 4.38, 0.03, 6 - 3 * i + (hex === red ? 0 : 1.5))
    })
    repeat(38, 0xffe6bc, (i, n) => {
      n.scale.set(0.095, 0.012, 1.9)
      n.position.set((side * laneWidth) / 2, 0.01, 6 - 4.5 * i)
    })
    for (const [hex, y, h] of [
      [ivory, 0.43, 0.98],
      [red, 0.76, 0.19],
    ]) {
      repeat(20, hex, (i, n) => {
        const width = hex === red ? 0.185 : 0.16
        n.scale.set(width, h, width)
        n.position.set(side * 5, y, 6 - 9 * i)
      })
    }
    // Keep the last cactus beyond the fog even just before the 54 m wrap.
    const cap = new SphereGeometry(1, 10, 6)
    function cactusPart(shape: BufferGeometry, hex: number, dx: number, y: number,
      width = 1, height = width, depth = width) {
      repeat(10, hex, (i, n) => {
        const s = [1.1, 0.78, 1.35][i % 3]
        n.position.set(side * (6.8 + dx * s + 1.55 * (i % 3)),
          y * s - 0.06, (side === 1 ? 1 : -7) - 18 * i)
        n.scale.set(width * s, height * s, depth * s)
      }, shape)
    }
    const jade = 0x16705b
    cactusPart(new CylinderGeometry(0.22, 0.26, 3.08, 10), jade, 0, 1.54)
    cactusPart(cap, jade, 0, 3.08, 0.22)
    for (const dir of [-1, 1]) {
      const y = dir < 0 ? 1.04 : 1.6
      const tip = dir < 0 ? 2.07 : 2.52
      const path = new CatmullRomCurve3([
        new Vector3(0, y, 0), new Vector3(side * dir * 0.49, y + 0.04, 0),
        new Vector3(side * dir * 0.73, y + 0.3, 0), new Vector3(side * dir * 0.73, tip, 0)
      ])
      cactusPart(new TubeGeometry(path, 14, 0.165, 9, false), jade, 0, 0)
      cactusPart(cap, jade, dir * 0.73, tip, 0.165)
    }
    cactusPart(cap, 0xff4852, -0.73, 2.25, 0.135, 0.105)
    cactusPart(cap, 0xffcb35, -0.73, 2.34, 0.065)
    cactusPart(cap, 0xb65440, 0, 0.004, 0.78, 0.025, 0.47)
    const rock = new DodecahedronGeometry()
    for (let i = 0; i < 29; i++) {
      const slot = i % 9
      const stone = new Mesh(rock, color(slot % 2 ? 0xb94f42 : 0xe36540))
      // Stagger boulders halfway between possible cactus positions.
      stone.position.set(side * (6.1 + ((slot * 7) % 11)), 0.04, (side === 1 ? 4 : 8) - 6 * i)
      stone.scale.set(1 + (slot % 3), 0.4 + (slot % 4) * 0.34, 1.25)
      stone.rotation.y = slot
      road.add(stone)
    }
    for (let i = 0; i < 9; i++) {
      const height = 5 + ((i * 5 + (side + 1) * 3) % 9)
      const mesa = new Mesh(
        new CylinderGeometry(2 + (i % 4), 9, height, 7),
        color(i % 2 ? 0xa64a54 : 0xbb5253)
      )
      mesa.position.set(
        side * (20.5 + i * 4.5),
        height / 2 - 0.16,
        -38 - 12 * Math.sin(i + side)
      )
      scene.add(mesa)
    }
  }

  const footprint = new Shape()
  footprint.moveTo(-0.72, -1.85)
  footprint.lineTo(0.72, -1.85)
  footprint.quadraticCurveTo(1.06, -1.85, 1.06, -1.45)
  footprint.lineTo(1.06, 1.45)
  footprint.quadraticCurveTo(1.06, 1.85, 0.72, 1.85)
  footprint.lineTo(-0.72, 1.85)
  footprint.quadraticCurveTo(-1.06, 1.85, -1.06, 1.45)
  footprint.lineTo(-1.06, -1.45)
  footprint.quadraticCurveTo(-1.06, -1.85, -0.72, -1.85)
  const shadow = new Mesh(
    new ShapeGeometry(footprint),
    new MeshBasicMaterial({ color: 0x100b23, transparent: true, opacity: 0.65 })
  )
  shadow.rotation.x = -Math.PI / 2
  scene.add(shadow)
  const jets = new Group()
  car.add(jets)
  for (const side of [-1, 1]) {
    for (const core of [false, true]) {
      const flame = new Mesh(
        new CylinderGeometry(0.02, core ? 0.09 : 0.17, core ? 0.86 : 1.45, 8),
        new MeshBasicMaterial({ color: core ? 0xffffff : 0x30eeff, transparent: true, opacity: core ? 1 : 0.72 })
      )
      flame.rotation.x = Math.PI / 2
      flame.position.set(side * 0.57, 0.31, core ? 2.14 : 2.44)
      jets.add(flame)
    }
  }
  const sparks = Array.from({ length: 16 }, (_, i) => {
    const spark = new Mesh(cube, new MeshBasicMaterial({color: i % 2 ? 0xffdf35 : 0xfffee3}))
    scene.add(spark)
    return spark
  })
  function token() {
    const group = new Group()
    const disk = new Mesh(
      new CylinderGeometry(0.545, 0.545, 0.16, 20),
      new MeshBasicMaterial({ color: 0xffae15 })
    )
    disk.rotation.x = Math.PI / 2
    group.add(disk)
    const ring = new Mesh(
      new TorusGeometry(0.47, 0.065, 8, 24),
      new MeshBasicMaterial({ color: 0xffed81 })
    )
    ring.position.z = 0.09
    group.add(ring)
    const gem = block(group, 0, 0, 0.108, 0.39, 0.39, 0.038, 0xfffbc3)
    gem.rotation.z = Math.PI / 4
    return group
  }
  const amber = new MeshStandardMaterial({ color: 0xff7800, emissive: 0xffb400 })
  function barrier() {
    const group = new Group()
    const rubber = 0x19172a
    const steel = 0x514d65
    const shade = new Mesh(new CylinderGeometry(1, 1, 0.008, 20),
      new MeshBasicMaterial({ color: 0x100b23, transparent: true, opacity: 0.6 }))
    shade.scale.set(1.29, 1, 0.56)
    shade.position.set(0.05, 0.009, -0.04)
    group.add(shade)

    // Bevel the housing and fit the reflective face inside its dark lip.
    function panel(w: number, h: number, z: number, depth: number, hex: number) {
      const shape = new Shape()
      const c = 0.085
      shape.moveTo(-w + c, -h)
      shape.lineTo(w - c, -h)
      shape.lineTo(w, -h + c)
      shape.lineTo(w, h - c)
      shape.lineTo(w - c, h)
      shape.lineTo(-w + c, h)
      shape.lineTo(-w, h - c)
      shape.lineTo(-w, -h + c)
      shape.closePath()
      const body = new Mesh(new ExtrudeGeometry(shape, {
        depth, bevelSize: 0.025, bevelThickness: 0.025, bevelSegments: 1
      }), color(hex))
      body.position.set(0, 0.81, z)
      group.add(body)
    }
    panel(1.19, 0.44, -0.17, 0.34, rubber)
    panel(1.13, 0.37, 0.17, 0.055, 0xe61925)
    const stripes: Shape[] = []
    const lens = new CylinderGeometry(0.096, 0.13, 0.18, 12)
    const socket = new CylinderGeometry(0.16, 0.18, 0.085, 12)
    for (const s of [-1, 1]) {
      const x = s * 0.85
      block(group, x, 0.08, 0, 0.58, 0.16, 0.82, rubber)
      block(group, x, 0.19, 0, 0.42, 0.08, 0.61, steel)
      block(group, x, 0.29, 0, 0.22, 0.18, 0.25, rubber)
      block(group, x, 0.087, 0.411, 0.32, 0.061, 0.018, red)
      const base = new Mesh(socket, color(steel))
      base.position.set(x, 1.31, 0)
      const beacon = new Mesh(lens, amber)
      beacon.position.set(x, 1.44, 0)
      group.add(base, beacon)
      for (const a of [0.14, 0.59]) {
        const stripe = new Shape()
        stripe.moveTo(s * a, 0.344)
        stripe.lineTo(s * (a + 0.24), 0.344)
        stripe.lineTo(s * (a + 0.47), -0.344)
        stripe.lineTo(s * (a + 0.23), -0.344)
        stripe.closePath()
        stripes.push(stripe)
      }
    }
    // Cut the warning symbol from the same reflective tape as the stripes.
    const mark = new Shape()
    mark.moveTo(-0.086, 0.28)
    mark.lineTo(0.086, 0.28)
    mark.lineTo(0.058, -0.076)
    mark.lineTo(-0.058, -0.076)
    mark.closePath()
    const dot = new Shape()
    dot.absarc(0, -0.218, 0.075, 0, Math.PI * 2, false)
    stripes.push(mark, dot)
    const tape = new Mesh(new ShapeGeometry(stripes), new MeshBasicMaterial({color: 0xfff9eb}))
    tape.position.set(0, 0.81, 0.262)
    group.add(tape)
    return group
  }
  const coin = token(),
    wall = barrier()
  const gates = track.rows.map(() => {
    const gate = new Group()
    const pickup = coin.clone()
    gate.add(pickup)
    const barriers = []
    for (let lane = 0; lane < 3; lane++) {
      const obstacle = wall.clone()
      obstacle.position.x = laneX(lane)
      barriers.push({ lane, obstacle })
      gate.add(obstacle)
    }
    scene.add(gate)
    return { gate, pickup, barriers }
  })
  const finish = new Group()
  scene.add(finish)
  for (const s of [-1, 1]) block(finish, s * 4.2, 2.5, 0, 0.21, 5, 0.24, ivory)
  for (let i = 0; i < 16; i++) {
    for (let j = 0; j < 2; j++) {
      const hex = (i + j) % 2 ? 0x190f2d : ivory
      block(finish, (i - 7.5) * 0.54, 4.32 + j * 0.54, 0, 0.54, 0.54, 0.2, hex)
      block(finish, (i - 7.5) * 0.54, 0.02, j * 0.54, 0.54, 0.02, 0.54, hex)
    }
  }
  let menu = false
  function composeHome() {
    const wide = camera.aspect >= 1.12
    const depth = wide ? Math.max(5.25, 3.95 * camera.aspect) : Math.max(5.5, 5.45 / camera.aspect)
    camera.fov = 54
    camera.position.set(wide ? -depth * camera.aspect * .205 : 0, .77 + depth * (wide ? .315 : .36), depth)
    camera.rotation.set(wide ? -.16 : -.12, 0, 0)
    camera.updateProjectionMatrix()
  }
  const resize = () => {
    const w = canvas.clientWidth,
      h = canvas.clientHeight
    if (!w || !h) return
    const scale = Math.min(window.devicePixelRatio, 2, Math.sqrt(2200000 / (w * h)))
    renderer.setDrawingBufferSize(w, h, scale)
    camera.aspect = w / h
    camera.fov = Math.max(54, (Math.atan(0.58 / camera.aspect) * 360) / Math.PI)
    camera.updateProjectionMatrix()
    if (menu) composeHome()
    renderer.render(scene, camera)
  }
  const observer = new ResizeObserver(resize)
  observer.observe(canvas)
  resize()

  return {
    draw(race: Race, home = false) {
      if (menu && !home) {
        camera.fov = Math.max(54, (Math.atan(0.58 / camera.aspect) * 360) / Math.PI)
        camera.updateProjectionMatrix()
      }
      menu = home
      const t = race.distance * 2
      amber.emissiveIntensity = 0.12 + 2.6 * Math.pow(Math.cos(t * 2.2), 6)
      road.position.z = (race.distance * gap) % 54
      const x = laneX(race.position)
      car.position.set(x, 0.04, 0)
      car.rotation.y = home ? 1.04 : -race.steer * 0.23
      car.rotation.z = 0.055 * race.steer
      jets.visible = race.turbo && race.phase !== 'crashed'
      jets.scale.z = 1 + 0.055 * Math.sin(t * 51)
      sparks.forEach((s, i) => {
        const impact = race.bump > 0
        s.visible = race.flash > 0 || impact
        if (!s.visible) return
        const u = 1 - (impact ? race.bump / 0.55 : race.flash / 0.52)
        s.material.color.setHex(i % 2 ? (impact ? red : 0xffdf35) : ivory)
        const angle = i * 2.4
        s.position.set(laneX(race.crossingLane) + Math.cos(angle) * (0.65 + u * 1.6),
          1 + u * (4 + i % 4) - 5 * u * u, Math.sin(angle) * 1.3 + u * 2)
        s.rotation.set(angle, u * 9, angle + u * 4)
        s.scale.setScalar((impact ? 0.24 : 0.15) * (1 - u))
      })
      shadow.position.set(x, 0.043, 0.08)
      shadow.rotation.z = car.rotation.y
      camera.position.set(x * 0.46, 4.45, 7.9)
      camera.rotation.x = -0.262
      camera.rotation.z = Math.sin(t * 56) * race.bump * 0.046
      if (home) composeHome()
      gates.forEach(({ gate, pickup, barriers }, i) => {
        gate.position.z = (race.distance - i - 1) * gap
        // Keep the entire row scrolling until it clears the chase camera.
        gate.visible = !home && gate.position.z > -104 && gate.position.z < camera.position.z + 2
        if (!gate.visible) return
        const hitLane = i === race.passed - 1 ? race.crossingLane : -1
        const row = track.rows[i]
        pickup.position.x = laneX(row.indexOf('*'))
        pickup.visible = hitLane !== row.indexOf('*')
        for (const { lane, obstacle } of barriers) obstacle.visible = row[lane] === 'X' && lane !== hitLane
        pickup.position.y = 1 + 0.1 * Math.sin(t * 3 + i)
        pickup.rotation.set(-0.25, 0.52 * Math.sin(t * 3 + i), 0)
      })
      finish.position.z = (race.distance - track.rows.length - 1) * gap
      renderer.render(scene, camera)
    },
    dispose() {
      observer.disconnect()
      release(scene)
      renderer.dispose()
    },
  }
}

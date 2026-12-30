import {
  Box3,
  BoxGeometry,
  type BufferGeometry,
  CircleGeometry,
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
  Vector3,
  WebGLRenderer,
} from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import type { Race, Track } from '@src/lib/play/rally/race'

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

export async function loadCar(bytes: Uint8Array) {
  const { scene } = await new GLTFLoader().parseAsync(
    Uint8Array.from(bytes).buffer,
    ''
  )
  const bounds = new Box3().setFromObject(scene)
  const size = bounds.getSize(new Vector3())
  const scale = Math.min(1.95 / size.x, 3.55 / size.z, 2.1 / size.y)
  if (bounds.isEmpty() || !Number.isFinite(scale)) {
    release(scene)
    return new Error('Model a solid car in this KCL file to start driving.')
  }
  const car = new Group()
  const center = bounds.getCenter(new Vector3())
  const offset = new Group()
  offset.position.set(-center.x, -bounds.min.y, -center.z)
  offset.add(scene)
  car.add(offset)
  car.scale.setScalar(scale)
  scene.traverse((obj) => {
    if (obj instanceof Mesh && obj.material instanceof MeshStandardMaterial) {
      obj.material.metalness = Math.min(0.25, obj.material.metalness)
      obj.material.roughness = 0.45
    }
  })
  return { car, dispose: () => release(car) }
}

export function createRoad(
  canvas: HTMLCanvasElement,
  car: Group,
  track: Track
) {
  const renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true })
  const scene = new Scene()
  scene.fog = new Fog(0xffaf86, 17, 76)
  const camera = new PerspectiveCamera(54, 1, 0.1, 115)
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
  block(scene, 0, -0.17, -40, 200, 0.22, 110, 0xe58757)
  block(scene, 0, -0.1, -40, 9, 0.2, 110, asphalt)
  for (const side of [-1, 1]) {
    block(scene, side * 4.06, 0.006, -40, 0.09, 0.01, 110, ivory)
    block(scene, side * 4.38, 0.026, -40, 0.32, 0.052, 110, ivory)
  }

  // Recycle a short stretch of scenery as the car advances.
  const instance = new Object3D()
  function repeat(
    count: number,
    hex: number,
    place: (i: number, node: Object3D) => void
  ) {
    const mesh = new InstancedMesh(cube, color(hex), count)
    for (let i = 0; i < count; i++) {
      instance.rotation.set(0, 0, 0)
      place(i, instance)
      instance.updateMatrix()
      mesh.setMatrixAt(i, instance.matrix)
    }
    road.add(mesh)
  }
  for (const side of [-1, 1]) {
    repeat(36, red, (i, n) => {
      n.scale.set(0.34, 0.06, 1.5)
      n.position.set(side * 4.38, 0.03, 6 - 3 * i)
    })
    repeat(24, 0xffe6bc, (i, n) => {
      n.scale.set(0.095, 0.012, 1.9)
      n.position.set((side * laneWidth) / 2, 0.01, 6 - 4.5 * i)
    })
    for (const [hex, y, h] of [
      [ivory, 0.43, 0.98],
      [red, 0.76, 0.19],
    ]) {
      repeat(13, hex, (i, n) => {
        n.scale.set(0.16, h, 0.16)
        n.position.set(side * 5, y, 6 - 9 * i)
      })
    }
    const cactus = 0x146759
    function stem(dx: number, y: number, w: number, h: number) {
      repeat(6, cactus, (i, n) => {
        const s = [1.1, 0.68, 1.35][i % 3]
        n.position.set(
          side * (6.8 + dx * s + 2 * (i % 3)),
          y * s,
          (side === 1 ? 1 : -7) - 18 * i
        )
        n.scale.set(w * s, h * s, 0.36 * s)
      })
    }
    stem(0, 1.52, 0.42, 3.3)
    stem(-0.37, 1.07, 0.88, 0.36)
    stem(-0.73, 1.52, 0.32, 1.21)
    stem(0.34, 1.65, 0.83, 0.31)
    stem(0.68, 1.95, 0.32, 0.93)
    const rock = new DodecahedronGeometry()
    for (let i = 0; i < 23; i++) {
      const slot = i % 9
      const stone = new Mesh(rock, color(slot % 2 ? 0xb94f42 : 0xe36540))
      stone.position.set(side * (5.6 + ((slot * 7) % 11)), 0.04, 5 - 6 * i)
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
        side * (14 + i * 5),
        height / 2 - 0.16,
        -38 - 12 * Math.sin(i + side)
      )
      scene.add(mesa)
    }
  }

  const shadow = new Mesh(
    new CircleGeometry(1, 32),
    new MeshBasicMaterial({ color: 0x100b23, transparent: true, opacity: 0.65 })
  )
  shadow.rotation.x = -Math.PI / 2
  shadow.scale.set(1.25, 2.15, 1)
  scene.add(shadow)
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
  function barrier() {
    const group = new Group()
    for (const s of [-1, 1]) {
      block(group, s * 0.77, 0.32, 0, 0.16, 0.68, 0.38, 0x231e37)
      block(group, s * 0.77, 0.09, 0, 0.51, 0.18, 0.72, 0x231e37)
    }
    block(group, 0, 0.78, 0, 2.32, 0.82, 0.39, red)
    for (const x of [-0.8, -0.25, 0.3, 0.85])
      block(group, x, 0.78, 0.203, 0.27, 0.87, 0.025, ivory).rotation.z = -0.42
    return group
  }
  const coin = token(),
    wall = barrier()
  const gates = track.rows.map((row) => {
    const gate = new Group()
    const pickup = coin.clone()
    pickup.position.x = laneX(row.indexOf('*'))
    gate.add(pickup)
    for (let lane = 0; lane < 3; lane++) {
      if (row[lane] !== 'X') continue
      const obstacle = wall.clone()
      obstacle.position.x = laneX(lane)
      gate.add(obstacle)
    }
    scene.add(gate)
    return { gate, pickup }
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
  const resize = () => {
    const w = canvas.clientWidth,
      h = canvas.clientHeight
    if (!w || !h) return
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    renderer.setSize(w, h, false)
    camera.aspect = w / h
    camera.fov = Math.max(54, (Math.atan(0.58 / camera.aspect) * 360) / Math.PI)
    camera.updateProjectionMatrix()
    renderer.render(scene, camera)
  }
  const observer = new ResizeObserver(resize)
  observer.observe(canvas)
  resize()

  return {
    draw(race: Race) {
      const t = race.distance * 2
      road.position.z = (race.distance * gap) % 54
      const x = laneX(race.position)
      car.position.set(x, 0.04, 0)
      car.rotation.y = (race.position - race.lane) * 0.26
      car.rotation.z = 0.05 * (race.position - race.lane)
      shadow.position.set(x, 0.028, 0.08)
      camera.position.set(x * 0.46, 5.1, 7.9)
      camera.rotation.x = -0.342
      camera.rotation.z = Math.sin(t * 56) * race.bump * 0.046
      gates.forEach(({ gate, pickup }, i) => {
        gate.position.z = (race.distance - i - 1) * gap
        gate.visible = i >= race.passed && gate.position.z > -73
        pickup.position.y = 1 + 0.1 * Math.sin(t * 3 + i)
        pickup.rotation.set(-0.25, 0.52 * Math.sin(t * 3 + i), 0)
      })
      finish.position.z = (race.distance - track.rows.length - 1) * gap
      renderer.render(scene, camera)
    },
    dispose() {
      observer.disconnect()
      scene.remove(car)
      release(scene)
      renderer.dispose()
    },
  }
}

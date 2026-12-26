import type { SolidModel } from '@src/lib/kcl/scene/solidMeshes'
import {
  type Cue,
  cameraAt,
  place,
  type Story,
} from '@src/lib/workInstructions/walkthrough/story'
import {
  BufferGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  DirectionalLight,
  DoubleSide,
  EdgesGeometry,
  Float32BufferAttribute,
  FrontSide,
  Group,
  HemisphereLight,
  LineBasicMaterial,
  LineSegments,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  OrthographicCamera,
  PCFSoftShadowMap,
  PlaneGeometry,
  PMREMGenerator,
  Raycaster,
  Scene,
  ShadowMaterial,
  Vector2,
  Vector3,
  WebGLRenderer,
} from 'three'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import { toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js'

export const look = { yaw: 0, pitch: 0, zoom: 1, h: 0, v: 0 }
export type Viewpoint = typeof look
const tone: Record<string, number> = {
  housing: 0x146da0,
  ball: 0xc7d3e1,
  outletSeat: 0xf3ead3,
  inletSeat: 0xf3ead3,
  outletGasket: 0xb85f38,
  inletGasket: 0xb85f38,
  stem: 0xb4c1c7,
  packingGland: 0xcea253,
  handle: 0x1656bd,
  lockNut: 0xe5c278,
  inletFlange: 0x93adbf,
  outletFlange: 0x93adbf,
}
const colors = [
  0x94a9ba, 0xb6c8cf, 0x4886aa, 0xcba35f, 0xa9b9c8, 0x778fa4, 0x4378a1,
]
export function hue(label: string, index: number, valve: boolean) {
  return valve ? (tone[label] ?? colors[0]) : colors[index % colors.length]
}
const vector = (v: number[]) => new Vector3().fromArray(v)
const degrees = Math.PI / 180

export function makeStage(canvas: HTMLCanvasElement, model: SolidModel) {
  const renderer = new WebGLRenderer({
    canvas,
    antialias: true,
    preserveDrawingBuffer: true,
    alpha: false,
  })
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = PCFSoftShadowMap
  const scene = new Scene()
  const environment = new RoomEnvironment()
  const generator = new PMREMGenerator(renderer)
  const lightmap = generator.fromScene(environment, 0.032)
  scene.environment = lightmap.texture
  scene.environmentIntensity = 0.82
  environment.dispose()
  generator.dispose()
  const key = new DirectionalLight(0xfff8f0, 1.25)
  const fill = new DirectionalLight(0xe4f1ff, 0.58)
  fill.position.set(-3, -1, 5)
  scene.add(key, key.target, fill, new HemisphereLight(0xf2f8ff, 0xa2b3c5, 0.5))
  const camera = new OrthographicCamera()
  camera.up.set(0, 0, 1)
  const ray = new Raycaster()
  const bodies = model.parts.map((part) => {
    const geometry = new BufferGeometry()
    geometry.setAttribute(
      'position',
      new Float32BufferAttribute(part.positions, 3)
    )
    const smooth =
      part.positions.length < 800000
        ? toCreasedNormals(geometry, Math.PI / 5)
        : geometry
    if (smooth !== geometry) {
      geometry.dispose()
    }
    if (!smooth.hasAttribute('normal')) {
      smooth.computeVertexNormals()
    }
    const material = new MeshStandardMaterial({
      side: DoubleSide,
      roughness: 0.35,
      metalness: 0.38,
      polygonOffset: true,
      polygonOffsetUnits: 1,
      polygonOffsetFactor: 1,
    })
    const mesh = new Mesh(smooth, material)
    mesh.receiveShadow = true
    mesh.name = part.key
    const wire =
      part.positions.length < 800000
        ? new EdgesGeometry(smooth, 27)
        : new BufferGeometry()
    const edges = new LineSegments(
      wire,
      new LineBasicMaterial({
        color: 0x142c43,
        transparent: true,
        opacity: 0.48,
        depthWrite: false,
      })
    )
    mesh.add(edges)
    scene.add(mesh)
    return { mesh, material, edges, part }
  })
  const shadow = new Mesh(
    new PlaneGeometry(1, 1),
    new ShadowMaterial({ opacity: 0.105, color: 0x17314b, depthWrite: false })
  )
  shadow.receiveShadow = true
  key.shadow.mapSize.set(1024, 1024)
  key.shadow.radius = 3
  scene.add(shadow)
  const byKey = new Map(bodies.map((b) => [b.part.key, b]))
  const activeColor = new Color()
  const arrowCylinder = new CylinderGeometry(1, 1, 1, 12)
  const arrowCone = new ConeGeometry(1, 1, 24)
  const arrows = Array.from({ length: 10 }, () => {
    const m = new MeshBasicMaterial({
      depthTest: false,
      depthWrite: false,
      transparent: true,
    })
    const stem = new Mesh(arrowCylinder, m)
    const tip = new Mesh(arrowCone, m)
    const group = new Group()
    group.add(stem, tip)
    stem.renderOrder = 50
    tip.renderOrder = 50
    scene.add(group)
    return { group, m, stem, tip }
  })
  const up = new Vector3(0, 1, 0)
  function arrow(
    i: number,
    from: Vector3,
    delta: Vector3,
    r: number,
    color: number,
    opacity = 1,
    through = true
  ) {
    const { group, m, tip, stem } = arrows[i]
    const h = delta.length()
    if (h <= 1e-7) {
      return
    }
    const head = Math.min(h * 0.28, r * 7)
    const shaft = h - head
    m.color.setHex(color)
    m.opacity = opacity
    m.depthTest = !through
    group.position.copy(from)
    group.visible = true
    group.quaternion.setFromUnitVectors(up, delta.clone().normalize())
    stem.position.y = shaft / 2
    stem.scale.set(r, shaft, r)
    tip.position.y = h - head / 2
    tip.scale.set(head * 0.37, head, head * 0.37)
  }
  let w = 0,
    h = 0
  function size(width: number, height: number) {
    if (w !== width || h !== height) {
      w = Math.max(1, width)
      h = Math.max(1, height)
      renderer.setSize(w, h, false)
    }
  }
  function render(
    s: Story,
    cue: Cue,
    state: Viewpoint,
    orbit = 0,
    dark = false
  ) {
    renderer.setClearColor(dark ? 0x1c1c1c : 0xf9f9f9)
    shadow.material.color.setHex(dark ? 0x000000 : 0x17314b)
    shadow.material.opacity = dark ? 0.38 : 0.105
    const setting = cameraAt(s, cue, w / h, orbit)
    const height = setting.scale / state.zoom
    const yaw = (setting.yaw + state.yaw) * degrees
    const pitch =
      Math.max(-89.9, Math.min(89.9, setting.pitch + state.pitch)) * degrees
    const d = new Vector3(
      Math.sin(yaw) * Math.cos(pitch),
      -Math.cos(yaw) * Math.cos(pitch),
      Math.sin(pitch)
    )
    const center = vector(setting.center)
    const right = new Vector3().crossVectors(camera.up, d).normalize()
    const vertical = new Vector3().crossVectors(d, right)
    center
      .addScaledVector(right, state.h * height)
      .addScaledVector(vertical, state.v * height)
    const range = Math.max(
      s.size * 3,
      height * 2,
      s.separated.getSize(new Vector3()).length()
    )
    camera.near = 0.01 * range
    camera.far = 4 * range
    camera.position.copy(center).addScaledVector(d, 2 * range)
    camera.lookAt(center)
    camera.top = height / 2
    camera.bottom = -height / 2
    camera.left = (-height * w) / (2 * h)
    camera.right = -camera.left
    camera.updateProjectionMatrix()
    const base = s.assembled.getCenter(new Vector3())
    const radius = s.size * 1.32
    key.position.copy(base).addScaledVector(new Vector3(-1, -2, 3), s.size)
    key.target.position.copy(base)
    const sc = key.shadow.camera
    sc.near = s.size * 0.1
    sc.far = s.size * 8
    sc.left = -radius
    sc.right = radius
    sc.bottom = -radius
    sc.top = radius
    sc.updateProjectionMatrix()
    key.shadow.normalBias = s.size * 0.001
    key.shadow.bias = -0.0004
    shadow.scale.setScalar(s.size * 16)
    shadow.position.set(base.x, base.y, s.assembled.min.z - s.size * 0.03)
    key.castShadow = shadow.visible =
      !cue.isolate && cue.explode === 0 && pitch > 0
    for (const a of arrows) {
      a.group.visible = false
    }
    for (const item of s.parts) {
      const body = byKey.get(item.part.key)
      if (!body) {
        continue
      }
      const { mesh, edges, material, part } = body
      const p = place(s, cue, item)
      mesh.visible = p.opacity > 0
      if (!mesh.visible) {
        continue
      }
      const translucent = p.opacity < 1
      mesh.position.copy(p.offset)
      mesh.rotation.z = p.rotation
      mesh.castShadow = !translucent
      const selected = p.emphasis === 'selected'
      const moving = p.emphasis === 'inserting'
      const highlighted = selected || moving
      if (material.transparent !== translucent) {
        material.transparent = translucent
        material.depthWrite = !translucent
        material.side = translucent ? FrontSide : DoubleSide
        material.needsUpdate = true
      }
      material.opacity = p.opacity
      const metal =
        s.valve &&
        ['ball', 'stem', 'lockNut', 'packingGland'].includes(part.label)
      const polymer = s.valve && /Gasket|Seat/.test(part.label)
      material.metalness =
        highlighted || translucent ? 0.12 : polymer ? 0.03 : metal ? 0.87 : 0.38
      material.roughness = metal && !highlighted ? 0.24 : polymer ? 0.62 : 0.42
      const color = selected
        ? 0xf54a3c
        : moving
          ? 0x03c9c9
          : translucent
            ? 0x8996a3
            : hue(part.label, item.number - 1, s.valve)
      material.color.copy(activeColor.setHex(color))
      material.emissive.copy(activeColor)
      material.emissiveIntensity = highlighted ? 0.16 : 0
      edges.material.opacity = translucent
        ? p.opacity * 1.43
        : highlighted
          ? 0.51
          : 0.36
      edges.material.color.setHex(
        translucent && dark
          ? 0xc2d7ea
          : moving
            ? 0x005354
            : selected
              ? 0x6d1308
              : 0x102436
      )
      edges.renderOrder = 2
    }
    const current = s.steps[cue.step]
    if (cue.mode === 'Steps' && cue.path && current.step.kind === 'place') {
      const item = current.item
      const end = vector(item.part.min)
        .add(vector(item.part.max))
        .multiplyScalar(0.5)
      arrow(
        0,
        end.clone().add(item.move),
        item.move.clone().negate(),
        height * 0.0034,
        dark ? 0x739fff : 0x124fed,
        0.95
      )
      const origin = end.clone().addScaledVector(item.move, 1 - cue.progress)
      for (const [i, color] of [0xe54843, 0x239f66, 0x1a63e8].entries()) {
        arrow(
          i + 1,
          origin,
          new Vector3().setComponent(i, height * 0.116),
          height * 0.0025,
          color
        )
      }
    }
    if (cue.mode === 'Cycle' && s.valve) {
      // A direction marker only. The model does not compute fluid dynamics.
      const open = cue.angle <= 1
      arrow(
        0,
        new Vector3(-97, 0, 0),
        new Vector3(26, 0, 0),
        2,
        open ? (dark ? 0x52ceff : 0x008bca) : dark ? 0xffad59 : 0xbf6426
      )
      if (open) {
        arrow(
          1,
          new Vector3(71, 0, 0),
          new Vector3(26, 0, 0),
          2,
          dark ? 0x52ceff : 0x008bca
        )
        arrow(
          2,
          new Vector3(-69, 0, 0),
          new Vector3(138, 0, 0),
          0.87,
          dark ? 0x52ceff : 0x008bca,
          0.85,
          false
        )
      }
    }
    renderer.render(scene, camera)
  }
  function pick(x: number, y: number) {
    const b = canvas.getBoundingClientRect()
    ray.setFromCamera(
      new Vector2(
        ((x - b.left) / b.width) * 2 - 1,
        1 - ((y - b.top) / b.height) * 2
      ),
      camera
    )
    const hits = ray.intersectObjects(
      bodies.filter((b) => b.mesh.visible).map((b) => b.mesh),
      false
    )
    return (
      hits.find(
        (hit) =>
          (hit.object as Mesh<BufferGeometry, MeshStandardMaterial>).material
            .opacity >= 0.5
      ) ?? hits[0]
    )?.object.name
  }
  function dispose() {
    for (const { mesh, material, edges } of bodies) {
      mesh.geometry.dispose()
      material.dispose()
      edges.geometry.dispose()
      edges.material.dispose()
    }
    arrowCone.dispose()
    arrowCylinder.dispose()
    for (const a of arrows) {
      a.m.dispose()
    }
    key.shadow.dispose()
    shadow.geometry.dispose()
    shadow.material.dispose()
    lightmap.dispose()
    renderer.dispose()
  }
  return { render, size, pick, dispose }
}

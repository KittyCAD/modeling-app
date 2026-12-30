import {
  Box3,
  BoxGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  DirectionalLight,
  Group,
  HemisphereLight,
  IcosahedronGeometry,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  type Object3D,
  OrthographicCamera,
  PerspectiveCamera,
  Scene,
  SphereGeometry,
  TorusGeometry,
  Vector3,
  WebGLRenderer,
  Material,
  type BufferGeometry,
} from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import type { SceneSpec } from '@src/lib/play/scene'

export async function cadAsset(bytes: Uint8Array) {
  const { scene } = await new GLTFLoader().parseAsync(
    Uint8Array.from(bytes).buffer,
    ''
  )
  const bounds = new Box3().setFromObject(scene)
  const size = bounds.getSize(new Vector3())
  const longest = Math.max(size.x, size.y, size.z)
  const model = new Group()
  const pivot = new Group()
  pivot.position.copy(bounds.getCenter(new Vector3())).negate()
  pivot.add(scene)
  model.add(pivot)
  model.scale.setScalar(longest > 0 ? 1 / longest : 1)
  const geometry = new Set<BufferGeometry>()
  const materials = new Set<Material>()
  model.traverse((o) => {
    if (!(o instanceof Mesh)) return
    geometry.add(o.geometry)
    for (const mat of o.material instanceof Material
      ? [o.material]
      : o.material) {
      materials.add(mat)
      if (mat instanceof MeshStandardMaterial)
        mat.metalness = Math.min(mat.metalness, 0.3)
    }
  })
  return {
    model,
    dispose() {
      for (const g of geometry) g.dispose()
      for (const m of materials) m.dispose()
    },
  }
}

type Item = SceneSpec['objects'][number]
export function createView(
  canvas: HTMLCanvasElement,
  overlay: HTMLCanvasElement,
  model: Group
) {
  const renderer = new WebGLRenderer({ canvas, antialias: true })
  const hud = overlay.getContext('2d')
  const scene = new Scene()
  const sun = new DirectionalLight(0xfff1de)
  const bounce = new HemisphereLight(0xffffff, 0xdfd5ee)
  scene.add(sun, bounce)
  const ortho = new OrthographicCamera(-1, 1, 1, -1, 0.01, 20000)
  const perspective = new PerspectiveCamera(50, 1, 0.01, 20000)
  const shapes = {
    box: new BoxGeometry(),
    sphere: new SphereGeometry(0.5, 24, 16),
    cylinder: new CylinderGeometry(0.5, 0.5, 1, 32),
    cone: new ConeGeometry(0.5, 1, 32),
    torus: new TorusGeometry(0.39, 0.11, 12, 32),
    gem: new IcosahedronGeometry(0.5),
  }
  const tone = new Color()
  // Pool by rendering kind, not object ID. A script can reorder its scene,
  // change colors or spawn particles without leaking GPU resources.
  const pools = new Map<string, { nodes: Object3D[]; used: number }>()
  function place(item: Item) {
    const kind = item.shape === 'cad' ? 'cad' : item.flat ? 'flat' : 'lit'
    let pool = pools.get(kind)
    if (!pool) {
      pool = { nodes: [], used: 0 }
      pools.set(kind, pool)
    }
    const index = pool.used++
    let node = pool.nodes[index]
    if (!node) {
      if (item.shape === 'cad') {
        node = new Group()
        node.add(model.clone())
      } else {
        node = new Mesh(
          shapes[item.shape],
          item.flat
            ? new MeshBasicMaterial()
            : new MeshStandardMaterial({ roughness: 0.72 })
        )
      }
      pool.nodes.push(node)
      scene.add(node)
    }
    if (item.shape !== 'cad' && node instanceof Mesh) {
      node.geometry = shapes[item.shape]
      node.material.color.set(item.color)
      node.material.opacity = item.opacity
      node.material.transparent = item.opacity < 1
      node.material.depthWrite = item.opacity === 1
    }
    node.position.set(...item.p)
    node.scale.set(...item.s)
    node.rotation.set(...item.r)
    node.visible = true
  }
  let w = 0,
    h = 0
  function resize() {
    w = canvas.clientWidth
    h = canvas.clientHeight
    if (!w || !h) return
    const ratio = Math.min(2, window.devicePixelRatio)
    renderer.setPixelRatio(ratio)
    renderer.setSize(w, h, false)
    overlay.width = Math.round(w * ratio)
    overlay.height = Math.round(h * ratio)
    hud?.setTransform(ratio, 0, 0, ratio, 0, 0)
  }
  function draw(spec: SceneSpec) {
    if (!w || !h) return
    const cam = spec.camera
    const aspect = w / h
    const camera = cam.height ? ortho : perspective
    if (camera instanceof OrthographicCamera) {
      camera.top = (cam.height / 2) * Math.max(1, 1 / aspect)
      camera.bottom = -camera.top
      camera.right = camera.top * aspect
      camera.left = -camera.right
    } else {
      camera.aspect = aspect
      camera.fov = cam.fov
    }
    camera.updateProjectionMatrix()
    camera.position.set(...cam.eye)
    camera.lookAt(...cam.target)
    scene.background = tone.set(spec.background)
    sun.position.set(...spec.light.from)
    sun.intensity = spec.light.power
    bounce.intensity = spec.light.ambient
    for (const pool of pools.values()) pool.used = 0
    for (const item of spec.objects) place(item)
    for (const pool of pools.values()) {
      for (let i = pool.used; i < pool.nodes.length; i++)
        pool.nodes[i].visible = false
    }
    renderer.render(scene, camera)
    if (!hud) return
    hud.clearRect(0, 0, w, h)
    hud.textBaseline = 'middle'
    for (const line of spec.hud) {
      const size = Math.max(9, (Math.min(w, h) * line.size) / 600)
      const x = (w * line.x) / 100,
        y = (h * line.y) / 100
      hud.font = line.weight + ' ' + size + 'px system-ui, sans-serif'
      const align =
        line.align === 'left' || line.align === 'right' ? line.align : 'center'
      hud.textAlign = align
      const maxWidth = Math.max(
        1,
        (align === 'center'
          ? Math.min(x, w - x) * 2
          : align === 'left'
            ? w - x
            : x) - 10
      )
      if (line.bg) {
        const width = Math.min(maxWidth, hud.measureText(line.text).width)
        const left =
          align === 'left' ? x : align === 'center' ? x - width / 2 : x - width
        hud.fillStyle = line.bg
        hud.beginPath()
        hud.roundRect(
          left - size * 0.5,
          y - size * 0.8,
          width + size,
          1.6 * size,
          0.8 * size
        )
        hud.fill()
      }
      hud.fillStyle = line.color
      hud.fillText(line.text, x, y, maxWidth)
    }
  }
  return {
    resize,
    draw,
    aspect: () => (h ? w / h : 1),
    dispose() {
      for (const pool of pools.values())
        for (const node of pool.nodes)
          if (node instanceof Mesh) node.material.dispose()
      for (const g of Object.values(shapes)) g.dispose()
      renderer.dispose()
    },
  }
}

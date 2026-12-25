import type { SolidModel } from '@src/lib/kcl/scene/solidMeshes'
import {
  direction,
  placed,
  type Step,
} from '@src/lib/workInstructions/sequence'
import {
  ArrowHelper,
  Box3,
  BufferGeometry,
  DirectionalLight,
  DoubleSide,
  EdgesGeometry,
  Float32BufferAttribute,
  HemisphereLight,
  LineBasicMaterial,
  LineSegments,
  Mesh,
  MeshStandardMaterial,
  OrthographicCamera,
  Raycaster,
  Scene,
  Vector2,
  Vector3,
  WebGLRenderer,
} from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'

export type Drawing = {
  steps: Step[]
  index: number
  exploded: boolean
  context: boolean
}

export function assemblyView(
  canvas: HTMLCanvasElement,
  model: SolidModel,
  pick?: (key: string) => void
) {
  const renderer = new WebGLRenderer({ canvas, alpha: true, antialias: true })
  const camera = new OrthographicCamera(-1, 1, 1, -1, 0.01, 10000)
  camera.up.set(0, 0, 1)
  const controls = pick ? new OrbitControls(camera, canvas) : undefined
  const scene = new Scene()
  const key = new DirectionalLight(0xffffff, 2.2)
  key.position.set(2, -4, 7)
  const fill = new DirectionalLight(0xdce8ff, 1.2)
  fill.position.set(-5, 3, 2)
  scene.add(key, fill, new HemisphereLight(0xf2f7ff, 0x8996b6, 1.75))
  const bounds = new Box3()
  const pieces = model.parts.map((p) => {
    const geom = new BufferGeometry()
    geom.setAttribute('position', new Float32BufferAttribute(p.positions, 3))
    geom.computeVertexNormals()
    geom.computeBoundingBox()
    if (geom.boundingBox) {
      bounds.union(geom.boundingBox)
    }
    const mat = new MeshStandardMaterial({
      side: DoubleSide,
      roughness: 0.64,
      metalness: 0.16,
    })
    const mesh = new Mesh(geom, mat)
    const lines = new LineSegments(
      new EdgesGeometry(geom, 21),
      new LineBasicMaterial({ color: 0x212f49, transparent: true })
    )
    mesh.add(lines)
    scene.add(mesh)
    return {
      mesh,
      lines,
      part: p,
      anchor: new Vector3()
        .fromArray(p.min)
        .lerp(new Vector3().fromArray(p.max), 0.5),
    }
  })
  const focus = bounds.getCenter(new Vector3())
  const span = Math.max(0.1, bounds.getSize(new Vector3()).length())
  const guide = new ArrowHelper(
    new Vector3(0, 0, -1),
    focus,
    span * 0.12,
    0x1598ff
  )
  scene.add(guide)
  let token = 0
  let alive = true
  let start: Vector2 | undefined
  let drawing: Drawing | undefined
  function draw() {
    if (alive) {
      renderer.render(scene, camera)
    }
  }
  function frameAssembly() {
    camera.zoom = 1
    camera.near = span / 100
    camera.far = span * 25
    camera.position
      .copy(focus)
      .addScaledVector(new Vector3(1.18, -1.75, 1.25), span * 2.2)
    camera.lookAt(focus)
    controls?.target.copy(focus)
    controls?.update()
    camera.updateProjectionMatrix()
    draw()
  }
  function size(width: number, height: number) {
    const w = Math.max(width, 1),
      h = Math.max(height, 1)
    const ratio = pick ? Math.min(window.devicePixelRatio, 2) : 1
    renderer.setPixelRatio(Math.min(ratio, 3000 / Math.max(w, h)))
    renderer.setSize(w, h, false)
    const half = span * (drawing?.exploded ? 0.88 : 0.64)
    camera.top = half * Math.max(1, h / w)
    camera.bottom = -camera.top
    camera.right = half * Math.max(1, w / h)
    camera.left = -camera.right
    camera.updateProjectionMatrix()
    draw()
  }
  const resize = () => size(canvas.clientWidth, canvas.clientHeight)
  const observer = pick ? new ResizeObserver(resize) : undefined
  observer?.observe(canvas)
  controls?.addEventListener('change', draw)
  function apply(next: Drawing, t = 1) {
    drawing = next
    const step = next.steps[next.index]
    const prior = placed(next.steps, next.index)
    const dir = new Vector3(...direction(step.from))
    guide.visible = false
    for (const { mesh, lines, part, anchor } of pieces) {
      const active = part.key === step.part
      const future = !active && !prior.has(part.key)
      mesh.visible = !future || next.context
      mesh.material.color.setHex(
        active ? 0x259af3 : future ? 0xb6ccda : 0xbacada
      )
      mesh.material.transparent = future
      mesh.material.opacity = future ? 0.085 : 1
      mesh.material.depthWrite = !future
      mesh.material.needsUpdate = true
      lines.material.opacity = active ? 0.68 : future ? 0.18 : 0.53
      lines.material.color.setHex(
        future ? 0x819dbc : active ? 0x0a3f6a : 0x304457
      )
      mesh.position.set(0, 0, 0)
      if (next.exploded) {
        const out = anchor.clone().sub(focus)
        if (out.length() < 0.001) {
          out.copy(dir)
        }
        mesh.position.copy(out.normalize().multiplyScalar(0.22 * span))
      }
      if (active && step.kind === 'place') {
        mesh.position.addScaledVector(dir, (1 - t) * span * 0.28)
        const edge = part.max.reduce(
          (n, v, i) =>
            n + (Math.abs(dir.getComponent(i)) * (v - part.min[i])) / 2,
          0
        )
        guide.visible = true
        guide.position
          .copy(anchor)
          .add(mesh.position)
          .addScaledVector(dir, edge + span * 0.15)
        guide.setDirection(dir.clone().negate())
        guide.setLength(span * 0.13, span * 0.04, span * 0.025)
      }
    }
    draw()
  }
  function show(next: Drawing, play = false) {
    cancelAnimationFrame(token)
    const adjust = drawing?.exploded !== next.exploded
    apply(next)
    if (adjust && pick) {
      resize()
    }
    if (!play || next.steps[next.index].kind !== 'place') {
      return
    }
    const time = performance.now()
    function frame(now: number) {
      const t = Math.min(1, Math.max(0, (now - time) / 1250))
      apply(next, t * t * (3 - 2 * t))
      if (t < 1 && alive) {
        token = requestAnimationFrame(frame)
      }
    }
    token = requestAnimationFrame(frame)
  }
  function down(e: PointerEvent) {
    start = new Vector2(e.clientX, e.clientY)
  }
  function up(e: PointerEvent) {
    if (
      !pick ||
      !start ||
      start.distanceTo(new Vector2(e.clientX, e.clientY)) > 4
    ) {
      return
    }
    const box = canvas.getBoundingClientRect()
    const ray = new Raycaster()
    ray.setFromCamera(
      new Vector2(
        ((e.clientX - box.left) / box.width) * 2 - 1,
        1 - (2 * (e.clientY - box.top)) / box.height
      ),
      camera
    )
    const hits = ray.intersectObjects(
      pieces.filter((p) => p.mesh.visible).map((p) => p.mesh),
      false
    )
    const match = pieces.find((p) => p.mesh === hits[0]?.object)
    if (match) {
      pick(match.part.key)
    }
  }
  if (pick) {
    canvas.addEventListener('pointerdown', down)
    canvas.addEventListener('pointerup', up)
  }
  frameAssembly()
  if (pick) {
    resize()
  }
  return {
    fit: frameAssembly,
    show,
    size,
    dispose() {
      alive = false
      cancelAnimationFrame(token)
      observer?.disconnect()
      canvas.removeEventListener('pointerdown', down)
      canvas.removeEventListener('pointerup', up)
      controls?.removeEventListener('change', draw)
      controls?.dispose()
      for (const { mesh, lines } of pieces) {
        mesh.geometry.dispose()
        mesh.material.dispose()
        lines.geometry.dispose()
        lines.material.dispose()
      }
      guide.dispose()
      renderer.dispose()
    },
  }
}

import {
  BufferAttribute,
  BufferGeometry,
  Color,
  DoubleSide,
  Mesh,
  MeshBasicMaterial,
  EdgesGeometry,
  LineBasicMaterial,
  LineSegments,
  SphereGeometry,
  OrthographicCamera,
  Raycaster,
  Scene,
  Vector2,
  Vector3,
  WebGLRenderer,
} from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js'
import { palette, type Range } from '@src/lib/analysis/mesh'
import type { Surface } from '@src/lib/analysis/volume'

export function coloredSurface(data: number[]) {
  if (!data.length || data.length > 32 * 1024 * 1024)
    return new Error('Unsupported mesh size')
  const text = new TextDecoder().decode(Uint8Array.from(data))
  if (!/^v\s/m.test(text) || !/^f\s/m.test(text))
    return new Error('No surface faces')
  const group = new OBJLoader().parse(text)
  const object = group.children[0]
  if (group.children.length !== 1 || !(object instanceof Mesh))
    return new Error('Expected a single result surface')
  const geometry: BufferGeometry = object.geometry
  const p = geometry.getAttribute('position')
  const c = geometry.getAttribute('color')
  if (
    !p ||
    !c ||
    p.count !== c.count ||
    !p.count ||
    !p.array.every(Number.isFinite) ||
    !c.array.every(Number.isFinite)
  )
    return new Error('Expected vertex colors')
  return geometry
}

const ramp = palette.map((color) => new Color(color))

function resultGeometry(surface: Surface, range: Range) {
  const shape = new BufferGeometry()
  const colors = new Float32Array(surface.xyz.length)
  const span = range.max - range.min
  surface.values.forEach((value, i) => {
    const bin = span
      ? Math.floor(((value - range.min) * ramp.length) / span)
      : 5
    ramp[Math.max(0, Math.min(bin, ramp.length - 1))].toArray(colors, 3 * i)
  })
  shape.setAttribute('position', new BufferAttribute(surface.xyz, 3))
  shape.setAttribute('color', new BufferAttribute(colors, 3))
  shape.setIndex(new BufferAttribute(surface.triangles, 1))
  return shape
}

export function createResultView(
  canvas: HTMLCanvasElement,
  probe: (sample?: { value: number; id: number }) => void
) {
  const renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true })
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
  const scene = new Scene()
  const camera = new OrthographicCamera(-1, 1, 1, -1, 0.01, 100)
  camera.up.set(0, 0, 1)
  camera.position.set(-4, -6, 6)
  const controls = new OrbitControls(camera, canvas)
  controls.minZoom = 0.4
  controls.maxZoom = 30
  controls.update()
  controls.saveState()
  const fill = new MeshBasicMaterial({
    vertexColors: true,
    side: DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 1,
  })
  const lines = new MeshBasicMaterial({
    wireframe: true,
    color: 0x101727,
    transparent: true,
    opacity: 0.26,
    depthWrite: false,
    side: DoubleSide,
  })
  const mesh = new Mesh(new BufferGeometry(), fill)
  const wire = new Mesh(mesh.geometry, lines)
  mesh.add(wire)
  const marker = new Mesh(
    new SphereGeometry(0.014),
    new MeshBasicMaterial({ color: 0xffffff, depthTest: false })
  )
  marker.visible = false
  marker.renderOrder = 2
  scene.add(marker, mesh)
  const outline = new LineSegments(
    new BufferGeometry(),
    new LineBasicMaterial({ color: 0x101727, opacity: 0.52, transparent: true })
  )
  mesh.add(outline)
  const draw = () => renderer.render(scene, camera)
  const resize = () => {
    const w = canvas.clientWidth,
      h = canvas.clientHeight
    if (!w || !h) return
    renderer.setSize(w, h, false)
    const unit = 1.02 / Math.min(w, h)
    camera.left = -w * unit
    camera.right = w * unit
    camera.top = h * unit
    camera.bottom = -h * unit
    camera.updateProjectionMatrix()
    draw()
  }
  const observer = new ResizeObserver(resize)
  observer.observe(canvas)
  controls.addEventListener('change', draw)
  let current: Surface | undefined
  let down: Vector2 | undefined
  const start = (e: PointerEvent) => {
    down = new Vector2(e.clientX, e.clientY)
  }
  const pick = (e: PointerEvent) => {
    if (
      !current ||
      !down ||
      down.distanceTo(new Vector2(e.clientX, e.clientY)) > 4
    )
      return
    const box = canvas.getBoundingClientRect()
    const ray = new Raycaster()
    ray.setFromCamera(
      new Vector2(
        (2 * (e.clientX - box.left)) / box.width - 1,
        1 - (2 * (e.clientY - box.top)) / box.height
      ),
      camera
    )
    const hit = ray.intersectObject(mesh, false)[0]
    if (!hit?.face) {
      marker.visible = false
      probe()
      draw()
      return
    }
    const p = mesh.worldToLocal(hit.point)
    const attr = mesh.geometry.getAttribute('position')
    const { a, b, c } = hit.face
    let best = a
    const distance = (i: number) =>
      new Vector3().fromBufferAttribute(attr, i).distanceToSquared(p)
    for (const i of [b, c]) if (distance(i) < distance(best)) best = i
    marker.position.fromBufferAttribute(attr, best)
    mesh.localToWorld(marker.position)
    marker.visible = true
    probe({ value: current.values[best], id: best })
    draw()
  }
  canvas.addEventListener('pointerdown', start)
  canvas.addEventListener('pointerup', pick)
  return {
    show(source: number[] | Surface, range?: Range) {
      if ('xyz' in source && !range) return new Error('Missing field range')
      const shape =
        'xyz' in source
          ? resultGeometry(source, range!)
          : coloredSurface(source)
      if (shape instanceof Error) return shape
      shape.computeBoundingSphere()
      const bounds = shape.boundingSphere
      if (!bounds?.radius || !Number.isFinite(bounds.radius)) {
        shape.dispose()
        return new Error('Empty surface')
      }
      const frame = 'xyz' in source ? source.frame : undefined
      const scale = 1 / (frame?.radius ?? bounds.radius)
      mesh.scale.setScalar(scale)
      mesh.position
        .copy(frame ? new Vector3(...frame.center) : bounds.center)
        .multiplyScalar(-scale)
      mesh.geometry.dispose()
      marker.visible = false
      outline.geometry.dispose()
      // A section has interpolated triangles with no physical crease at their boundaries.
      outline.visible = !frame
      outline.geometry = frame
        ? new BufferGeometry()
        : new EdgesGeometry(shape, 38)
      wire.geometry = mesh.geometry = shape
      current = 'xyz' in source ? source : undefined
      probe()
      resize()
    },
    edges(enabled: boolean) {
      wire.visible = enabled
      draw()
    },
    reset() {
      controls.reset()
      marker.visible = false
      probe()
      draw()
    },
    dispose() {
      observer.disconnect()
      canvas.removeEventListener('pointerdown', start)
      canvas.removeEventListener('pointerup', pick)
      controls.removeEventListener('change', draw)
      controls.dispose()
      mesh.geometry.dispose()
      fill.dispose()
      lines.dispose()
      outline.geometry.dispose()
      outline.material.dispose()
      marker.material.dispose()
      marker.geometry.dispose()
      renderer.dispose()
    },
  }
}

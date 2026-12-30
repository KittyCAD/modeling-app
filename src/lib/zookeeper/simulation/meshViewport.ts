import { maxResultBytes } from '@src/lib/zookeeper/simulation/limits'
import {
  BufferAttribute,
  BufferGeometry,
  Color,
  DoubleSide,
  Mesh,
  MeshBasicMaterial,
  NoBlending,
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
import type { Surface, Range } from '@src/lib/zookeeper/simulation/volume'
export const palette = [
  '#440154',
  '#482878',
  '#3e4989',
  '#31688e',
  '#26828e',
  '#1f9e89',
  '#35b779',
  '#6ece58',
  '#b5de2b',
  '#fde725',
]

export function coloredSurface(data: number[] | Uint8Array) {
  if (!data.length || data.length > maxResultBytes)
    return new Error('Unsupported mesh size')
  const text = new TextDecoder().decode(
    data instanceof Uint8Array ? data : Uint8Array.from(data)
  )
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
  const color = new Color()
  surface.values.forEach((value, i) => {
    const t = span ? ((value - range.min) * (ramp.length - 1)) / span : 0
    const index = Math.min(ramp.length - 2, Math.max(0, Math.floor(t)))
    color
      .copy(ramp[index])
      .lerp(ramp[index + 1], t - index)
      .toArray(colors, 3 * i)
  })
  shape.setAttribute('position', new BufferAttribute(surface.xyz, 3))
  shape.setAttribute('color', new BufferAttribute(colors, 3))
  shape.setIndex(new BufferAttribute(surface.triangles, 1))
  return shape
}

export function createResultView(
  canvas: HTMLCanvasElement,
  probe: (sample?: number, pinned?: boolean) => void,
  expand: () => boolean
) {
  const renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true })
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
  const scene = new Scene()
  const camera = new OrthographicCamera(-1, 1, 1, -1, 0.01, 100)
  camera.up.set(0, 0, 1)
  camera.position.set(3, -7, 7)
  const controls = new OrbitControls(camera, canvas)
  controls.minZoom = 0.4
  controls.maxZoom = 30
  controls.update()
  controls.enablePan = false
  controls.saveState()
  const material = new MeshBasicMaterial({
    vertexColors: true,
    // Write only the nearest face to the alpha canvas. Even at zero opacity
    // its depth hides the wires on the far side of the section.
    blending: NoBlending,
    premultipliedAlpha: true,
    side: DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 1,
  })
  const mesh = new Mesh(new BufferGeometry(), material)
  const wire = new Mesh(
    mesh.geometry,
    new MeshBasicMaterial({
      wireframe: true,
      color: 0x97adc4,
      transparent: true,
      depthWrite: false,
    })
  )
  wire.visible = false
  mesh.add(wire)
  const marker = new Mesh(
    new SphereGeometry(0.014),
    new MeshBasicMaterial({
      color: 0xffffff,
      depthTest: false,
      transparent: true,
    })
  )
  marker.visible = false
  marker.renderOrder = 2
  scene.add(marker, mesh)
  const draw = () => renderer.render(scene, camera)
  let fit = 1
  const resize = () => {
    const w = canvas.clientWidth,
      h = canvas.clientHeight
    if (!w || !h) return
    renderer.setSize(w, h, false)
    const unit = 1.1 / Math.min(w, h * fit)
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
  let pinned = false
  let hoverFrame = 0
  const clear = () => {
    pinned = false
    marker.visible = false
    probe()
    draw()
  }
  const sample = (e: PointerEvent, pin: boolean) => {
    if (!current) return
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
      clear()
      return
    }
    if (!hit.barycoord) return
    const { a, b, c } = hit.face
    const { x, y, z } = hit.barycoord
    marker.position.copy(hit.point)
    marker.visible = true
    pinned = pin
    probe(
      current.values[a] * x + current.values[b] * y + current.values[c] * z,
      pin
    )
    draw()
  }
  const move = (e: PointerEvent) => {
    if (e.buttons || pinned || !current || e.pointerType === 'touch') return
    cancelAnimationFrame(hoverFrame)
    hoverFrame = requestAnimationFrame(() => sample(e, false))
  }
  const leave = () => {
    cancelAnimationFrame(hoverFrame)
    if (!pinned) clear()
  }
  const pick = (e: PointerEvent) => {
    const from = down
    down = undefined
    if (
      e.button !== 0 ||
      !from ||
      from.distanceTo(new Vector2(e.clientX, e.clientY)) > 4
    )
      return
    cancelAnimationFrame(hoverFrame)
    if (expand()) {
      clear()
      return
    }
    if (pinned) clear()
    else sample(e, true)
  }
  canvas.addEventListener('pointermove', move)
  canvas.addEventListener('pointerleave', leave)
  canvas.addEventListener('pointerdown', start)
  canvas.addEventListener('pointerup', pick)
  return {
    show(source: number[] | Uint8Array | Surface, range?: Range) {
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
      pinned = false
      marker.visible = false
      shape.computeBoundingBox()
      const size = shape.boundingBox?.getSize(new Vector3())
      fit = size
        ? Math.min(1.6, Math.max(1, size.x / Math.hypot(size.y, size.z)))
        : 1
      mesh.geometry = shape
      wire.geometry = shape
      current = 'xyz' in source ? source : undefined
      probe()
      resize()
    },
    setColorPercent(percent: number) {
      if (material.opacity === percent / 100) return
      material.opacity = percent / 100
      wire.visible = percent < 100
      wire.material.opacity = 1 - material.opacity
      draw()
    },
    zoom(factor: number) {
      camera.zoom = Math.max(
        controls.minZoom,
        Math.min(controls.maxZoom, camera.zoom * factor)
      )
      camera.updateProjectionMatrix()
      draw()
    },
    reset() {
      controls.reset()
      clear()
    },
    dispose() {
      observer.disconnect()
      cancelAnimationFrame(hoverFrame)
      canvas.removeEventListener('pointermove', move)
      canvas.removeEventListener('pointerleave', leave)
      canvas.removeEventListener('pointerdown', start)
      canvas.removeEventListener('pointerup', pick)
      controls.removeEventListener('change', draw)
      controls.dispose()
      mesh.geometry.dispose()
      material.dispose()
      wire.material.dispose()
      marker.material.dispose()
      marker.geometry.dispose()
      renderer.dispose()
      // Strict Mode can replay the effect on the same, still-mounted canvas.
      if (!canvas.isConnected) renderer.forceContextLoss()
    },
  }
}

import {
  AmbientLight,
  Box3,
  BufferGeometry,
  DirectionalLight,
  DoubleSide,
  Float32BufferAttribute,
  Mesh,
  MeshStandardMaterial,
  MOUSE,
  PerspectiveCamera,
  Scene,
  Sphere,
  Vector3,
  WebGLRenderer,
} from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { effect } from '@preact/signals-core'
import { selectedFaces, type Inspector } from '@src/lib/kcl/dfm/inspection'
import type { Inspection } from '@src/lib/kcl/dfm/protocol'

const colors: Record<string, number> = {
  Planar: 0xe5c46b,
  Cylinder: 0x52bd94,
  Cone: 0xe98451,
  Sphere: 0x62a7df,
  Torus: 0xd363ac,
}

export function createScene(
  host: HTMLElement,
  inspection: Inspection,
  inspector: Inspector
) {
  const renderer = new WebGLRenderer({ alpha: true, antialias: true })
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio))
  const scene = new Scene()
  const camera = new PerspectiveCamera(38, 1, 0.01, 10000)
  camera.up.set(0, 0, 1)
  const controls = new OrbitControls(camera, renderer.domElement)
  controls.mouseButtons = { LEFT: null, MIDDLE: MOUSE.PAN, RIGHT: MOUSE.ROTATE }
  const zoomDrag = (event: PointerEvent) => {
    controls.mouseButtons.RIGHT = event.ctrlKey ? MOUSE.DOLLY : MOUSE.ROTATE
  }
  renderer.domElement.addEventListener('pointerdown', zoomDrag, true)
  const light = new DirectionalLight(0xffffff, 2.2)
  camera.add(light)
  scene.add(camera, new AmbientLight(0xffffff, 1.5))
  const meshes = inspection.faces.flatMap((face) => {
    if (!face.mesh) return []
    const geometry = new BufferGeometry()
    geometry.setAttribute(
      'position',
      new Float32BufferAttribute(face.mesh.positions, 3)
    )
    geometry.setIndex([...face.mesh.indices])
    geometry.computeVertexNormals()
    const material = new MeshStandardMaterial({
      side: DoubleSide,
      roughness: 0.68,
    })
    const mesh = new Mesh(geometry, material)
    scene.add(mesh)
    return [{ face, mesh }]
  })
  const bounds = new Box3()
  for (const { mesh } of meshes) bounds.expandByObject(mesh)
  const { center, radius } = bounds.getBoundingSphere(new Sphere())
  const render = () => renderer.render(scene, camera)
  const fit = () => {
    const distance =
      (1.15 * Math.max(radius, 0.001)) /
      Math.sin(
        Math.atan(
          Math.tan((camera.fov * Math.PI) / 360) * Math.min(camera.aspect, 1)
        )
      )
    controls.target.copy(center)
    camera.position
      .copy(center)
      .addScaledVector(new Vector3(1, -1, 0.8).normalize(), distance)
    camera.near = distance / 10000
    camera.far = distance * 100
    camera.updateProjectionMatrix()
    controls.update()
    render()
  }
  let fitted = false
  const resize = new ResizeObserver(() => {
    const { clientWidth: w, clientHeight: h } = host
    if (!w || !h) return
    renderer.setSize(w, h)
    camera.aspect = w / h
    camera.updateProjectionMatrix()
    if (!fitted) fit()
    else render()
    fitted = true
  })
  host.append(renderer.domElement)
  resize.observe(host)
  controls.addEventListener('change', render)
  const stop = effect(() => {
    const selected = selectedFaces(inspection, inspector.selected.value)
    for (const { mesh, face } of meshes) {
      const highlight = selected.has(face.id)
      const surrounding = inspection.holes.length > 0 && !highlight
      mesh.visible = !surrounding || inspector.surroundings.value
      const material = mesh.material
      material.color.setHex(
        highlight ? 0x168cff : (colors[face.surface] ?? 0x929ca6)
      )
      material.opacity = surrounding ? inspector.opacity.value : 1
      material.transparent = material.opacity < 1
      material.depthWrite = !material.transparent
    }
    render()
  })
  return {
    fit,
    dispose: () => {
      stop()
      resize.disconnect()
      controls.removeEventListener('change', render)
      controls.dispose()
      renderer.domElement.removeEventListener('pointerdown', zoomDrag, true)
      renderer.domElement.remove()
      for (const { mesh } of meshes) {
        mesh.geometry.dispose()
        mesh.material.dispose()
      }
      renderer.dispose()
    },
  }
}

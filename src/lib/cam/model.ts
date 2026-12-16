import { stepFace } from '@src/lib/cam/faces'
import { addPreview } from '@src/lib/cam/overlay'
import type { PlanarFace, Toolpath } from '@src/lib/cam/facing'
import type { StepMesh } from 'occt-import-js'
import {
  Box3,
  Raycaster,
  Vector2,
  BufferGeometry,
  Color,
  DirectionalLight,
  DoubleSide,
  Float32BufferAttribute,
  HemisphereLight,
  Mesh,
  MeshStandardMaterial,
  OrthographicCamera,
  Scene,
  Sphere,
  WebGLRenderer,
} from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'

/** Each mounted copy owns its camera and draws only on input or resize. */
export function mountModel(host: HTMLElement, meshes: StepMesh[]) {
  const renderer = new WebGLRenderer({ alpha: true, antialias: true })
  const scene = new Scene()
  const camera = new OrthographicCamera()
  camera.up.set(0, 0, 1)
  const canvas = renderer.domElement
  canvas.setAttribute('aria-label', 'STEP model')
  const controls = new OrbitControls(camera, canvas)
  const parts: Mesh<BufferGeometry, MeshStandardMaterial>[] = []
  const draw = () => renderer.render(scene, camera)
  const observer = new ResizeObserver(resize)
  let disposed = false
  let overlay: ReturnType<typeof addPreview> | undefined
  function pick(clientX: number, clientY: number) {
    const box = canvas.getBoundingClientRect()
    const ray = new Raycaster()
    ray.setFromCamera(
      new Vector2(
        (2 * (clientX - box.left)) / box.width - 1,
        1 - (2 * (clientY - box.top)) / box.height
      ),
      camera
    )
    const hit = ray.intersectObjects<(typeof parts)[number]>(parts, false)[0]
    if (!hit || hit.faceIndex == null) return undefined
    return stepFace(
      meshes,
      parts.indexOf(hit.object),
      hit.object.geometry,
      hit.faceIndex
    )
  }
  function show(face?: PlanarFace, path?: Toolpath) {
    if (disposed) return
    overlay?.dispose()
    overlay = face ? addPreview(scene, face, path) : undefined
    draw()
  }
  function seek(fraction: number) {
    overlay?.seek(fraction)
    draw()
  }
  function dispose() {
    disposed = true
    overlay?.dispose()
    observer.disconnect()
    controls.removeEventListener('change', draw)
    controls.dispose()
    for (const part of parts) {
      part.geometry.dispose()
      part.material.dispose()
    }
    renderer.dispose()
    canvas.remove()
  }
  const bounds = new Sphere()
  function resize() {
    const { clientWidth: width, clientHeight: height } = host
    if (!width || !height) return
    const scale = (bounds.radius * 1.12) / Math.min(width, height)
    camera.right = width * scale
    camera.left = -camera.right
    camera.top = height * scale
    camera.bottom = -camera.top
    camera.updateProjectionMatrix()
    renderer.setSize(width, height)
    draw()
  }
  function fit() {
    controls.target.copy(bounds.center)
    camera.position
      .set(1, -1, 0.8)
      .multiplyScalar(bounds.radius * 3)
      .add(bounds.center)
    camera.zoom = 1
    camera.near = 0
    camera.far = bounds.radius * 10
    controls.update()
    resize()
  }
  try {
    for (const { attributes, index, color } of meshes) {
      const geometry = new BufferGeometry()
      geometry.setAttribute(
        'position',
        new Float32BufferAttribute(attributes.position.array, 3)
      )
      geometry.setIndex(index.array)
      if (attributes.normal)
        geometry.setAttribute(
          'normal',
          new Float32BufferAttribute(attributes.normal.array, 3)
        )
      else geometry.computeVertexNormals()
      const material = new MeshStandardMaterial({
        color: color ? new Color(...color) : 0x90adca,
        side: DoubleSide,
        roughness: 0.65,
      })
      const part = new Mesh(geometry, material)
      parts.push(part)
      scene.add(part)
    }
    new Box3().setFromObject(scene).getBoundingSphere(bounds)
    if (!(bounds.radius > 0 && Number.isFinite(bounds.radius))) {
      dispose()
      return new Error('No displayable STEP geometry.')
    }
    const key = new DirectionalLight(0xffffff, 2.2)
    key.position.set(4, -3, 6)
    scene.add(key, new HemisphereLight(0xffffff, 0xb6c5df, 1.7))
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    host.append(canvas)
    fit()
    controls.addEventListener('change', draw)
    observer.observe(host)
    return { fit, dispose, pick, show, seek }
  } catch (error) {
    dispose()
    return error instanceof Error ? error : new Error(String(error))
  }
}

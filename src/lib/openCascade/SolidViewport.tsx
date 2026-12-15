import { useEffect, useRef, useState } from 'react'
import {
  AmbientLight,
  BufferAttribute,
  BufferGeometry,
  DirectionalLight,
  Mesh,
  MeshStandardMaterial,
  OrthographicCamera,
  Scene,
  Vector3,
  WebGLRenderer,
} from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import type { SolidMesh } from '@src/lib/openCascade/geometry'

function createViewport(canvas: HTMLCanvasElement) {
  const renderer = new WebGLRenderer({ canvas, alpha: true, antialias: true })
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
  const scene = new Scene()
  const camera = new OrthographicCamera()
  camera.up.set(0, 0, 1)
  const controls = new OrbitControls(camera, canvas)
  const material = new MeshStandardMaterial({
    color: 0x87a9c4,
    roughness: 0.68,
  })
  const model = new Mesh(new BufferGeometry(), material)
  scene.add(model, new AmbientLight(0xffffff, 1.45))
  const sun = new DirectionalLight(0xffffff, 2.2)
  sun.position.set(4, -2, 7)
  scene.add(sun)
  let radius = 1
  let previousCenter: Vector3 | undefined
  const draw = () => renderer.render(scene, camera)
  const resize = () => {
    const { clientWidth: width, clientHeight: height } = canvas
    if (!width || !height) return
    renderer.setSize(width, height, false)
    const aspect = width / height
    camera.top = radius * 1.2 * Math.max(1, 1 / aspect)
    camera.bottom = -camera.top
    camera.right = camera.top * aspect
    camera.left = -camera.right
    camera.updateProjectionMatrix()
    draw()
  }
  const observer = new ResizeObserver(resize)
  observer.observe(canvas)
  controls.addEventListener('change', draw)
  return {
    show(mesh: SolidMesh) {
      const geometry = new BufferGeometry()
      geometry.setAttribute('position', new BufferAttribute(mesh.positions, 3))
      geometry.setAttribute('normal', new BufferAttribute(mesh.normals, 3))
      geometry.setIndex(new BufferAttribute(mesh.indices, 1))
      geometry.computeBoundingSphere()
      model.geometry.dispose()
      model.geometry = geometry
      const bounds = geometry.boundingSphere!
      const direction = previousCenter
        ? camera.position.clone().sub(controls.target).normalize()
        : new Vector3(1.5, -2, 1.25).normalize()
      const pan = previousCenter
        ? controls.target.clone().sub(previousCenter)
        : new Vector3()
      previousCenter = bounds.center
      radius = Math.max(bounds.radius, 1e-6)
      controls.target.copy(bounds.center).add(pan)
      camera.position
        .copy(controls.target)
        .addScaledVector(direction, radius * 4)
      camera.near = radius / 1000
      camera.far = radius * 100 + pan.length()
      controls.update()
      resize()
    },
    dispose() {
      observer.disconnect()
      controls.removeEventListener('change', draw)
      controls.dispose()
      model.geometry.dispose()
      material.dispose()
      renderer.dispose()
    },
  }
}

export function SolidViewport({ mesh }: { mesh: SolidMesh }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const viewport = useRef<ReturnType<typeof createViewport> | undefined>(
    undefined
  )
  const [error, setError] = useState<string>()
  useEffect(() => {
    if (!canvas.current) return
    try {
      viewport.current = createViewport(canvas.current)
    } catch {
      setError('The OpenCascade viewport could not start WebGL.')
      return
    }
    return () => {
      viewport.current?.dispose()
      viewport.current = undefined
    }
  }, [])
  useEffect(() => viewport.current?.show(mesh), [mesh])
  if (error) return <p role="alert">{error}</p>
  return (
    <canvas
      ref={canvas}
      className="absolute inset-0 block h-full w-full touch-none"
      aria-label="OpenCascade solid"
      role="img"
    />
  )
}

import { useEffect, useRef } from 'react'
import {
  AmbientLight,
  Box3,
  BufferGeometry,
  Color,
  DirectionalLight,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  Mesh,
  MeshStandardMaterial,
  PerspectiveCamera,
  Raycaster,
  Scene,
  Vector2,
  Vector3,
  WebGLRenderer,
} from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import type { Geometry } from '@src/lib/ifcSpike/model'

export function IfcViewport({
  geometry,
  selected,
  onPick,
}: {
  geometry: Geometry
  selected: Set<string>
  onPick: (id: string) => void
}) {
  const container = useRef<HTMLDivElement>(null)
  const selection = useRef<((ids: Set<string>) => void) | undefined>(undefined)
  const pick = useRef(onPick)
  pick.current = onPick
  useEffect(() => {
    const host = container.current
    if (!host) return
    const renderer = new WebGLRenderer({ antialias: true, alpha: true })
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    host.appendChild(renderer.domElement)
    const scene = new Scene()
    const group = new Group()
    scene.add(group, new AmbientLight(0xffffff, 1.65))
    const sun = new DirectionalLight(0xffffff, 2.4)
    sun.position.set(2, 5, 3)
    scene.add(sun)
    for (const [id, shape] of geometry) {
      const geo = new BufferGeometry()
      geo.setAttribute(
        'position',
        new Float32BufferAttribute(shape.points.flat(), 3)
      )
      geo.setIndex(shape.triangles.flat())
      geo.computeVertexNormals()
      const mesh = new Mesh(
        geo,
        new MeshStandardMaterial({ color: 0x9daab1, side: DoubleSide })
      )
      mesh.name = id
      group.add(mesh)
    }
    const bounds = new Box3().setFromObject(group)
    const center = bounds.getCenter(new Vector3())
    const radius = bounds.getSize(new Vector3()).length() / 2 || 1
    const camera = new PerspectiveCamera(38, 1, radius / 1000, radius * 100)
    camera.position
      .copy(center)
      .addScaledVector(new Vector3(1.4, 1, 1.35).normalize(), radius * 3.7)
    const controls = new OrbitControls(camera, renderer.domElement)
    controls.target.copy(center)
    const render = () => renderer.render(scene, camera)
    const resize = () => {
      const { width, height } = host.getBoundingClientRect()
      if (!width || !height) return
      renderer.setSize(width, height)
      camera.aspect = width / height
      camera.updateProjectionMatrix()
      render()
    }
    controls.addEventListener('change', render)
    controls.update()
    const observer = new ResizeObserver(resize)
    observer.observe(host)
    resize()
    selection.current = (ids) => {
      for (const child of group.children)
        if (child instanceof Mesh)
          child.material.color.copy(
            new Color(ids.has(child.name) ? 0xf4af4c : 0x9daab1)
          )
      render()
    }
    let start = new Vector2()
    const down = (e: PointerEvent) => {
      start.set(e.clientX, e.clientY)
    }
    const up = (e: PointerEvent) => {
      if (start.distanceTo(new Vector2(e.clientX, e.clientY)) > 4) return
      const rect = renderer.domElement.getBoundingClientRect()
      const ray = new Raycaster()
      ray.setFromCamera(
        new Vector2(
          (2 * (e.clientX - rect.left)) / rect.width - 1,
          1 - (2 * (e.clientY - rect.top)) / rect.height
        ),
        camera
      )
      const hit = ray.intersectObjects(group.children)[0]
      if (hit) pick.current(hit.object.name)
    }
    renderer.domElement.addEventListener('pointerdown', down)
    renderer.domElement.addEventListener('pointerup', up)
    return () => {
      observer.disconnect()
      controls.dispose()
      selection.current = undefined
      renderer.domElement.removeEventListener('pointerdown', down)
      renderer.domElement.removeEventListener('pointerup', up)
      for (const child of group.children)
        if (child instanceof Mesh) {
          child.geometry.dispose()
          child.material.dispose()
        }
      renderer.dispose()
      renderer.domElement.remove()
    }
  }, [geometry])
  useEffect(() => {
    selection.current?.(selected)
  }, [geometry, selected])
  return (
    <div
      className="h-full w-full"
      ref={container}
      aria-label="Imported IFC geometry"
    />
  )
}

import {
  AmbientLight, Box3, BufferGeometry, DirectionalLight, DoubleSide, Float32BufferAttribute, GridHelper,
  Mesh, MeshBasicMaterial, Raycaster, Scene, Sphere, Vector2, Vector3, WebGLRenderer,
} from 'three'
import type { Material, Object3D, Intersection } from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { createModelCamera } from './camera.ts'
import type { CameraSettings } from './camera-settings.ts'
import { cadFace, solidFaces } from './geometry.ts'
import { createCadEdges } from './edges.ts'
import type { FaceReference } from './geometry.ts'

function disposeObject(root: Object3D) {
  root.traverse((object) => {
    if (!(object instanceof Mesh)) return
    object.geometry.dispose()
    const materials: Material[] = Array.isArray(object.material) ? object.material : [object.material]
    for (const material of materials) material.dispose()
  })
}

export type SelectionMode = 'face' | 'edge' | 'body'

export function createModelViewport(host: HTMLElement, cameraSettings: CameraSettings, announce: (selection: string) => void) {
  const renderer = new WebGLRenderer({ alpha: true, antialias: true })
  const canvas = renderer.domElement
  canvas.setAttribute('aria-label', 'KCL model viewport')
  host.append(canvas)
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2))
  const scene = new Scene()
  const light = new DirectionalLight(0xfff6e6, 3)
  light.position.set(1, 2, 1.5)
  const fill = new DirectionalLight(0xcfe4ff, 1.1)
  fill.position.set(-1, .5, -1)
  scene.add(light, fill, new AmbientLight(0xffffff, .65))
  const picked = new MeshBasicMaterial({
    color: 0x4f82ff, transparent: true, opacity: .58, side: DoubleSide,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, depthWrite: false,
  })
  const faces = new WeakMap<Object3D, FaceReference>()
  const ray = new Raycaster()
  let model: Object3D | undefined
  let grid: GridHelper | undefined
  let edges: ReturnType<typeof createCadEdges> | undefined
  let mode: SelectionMode = 'face'
  const bodies = new Map<number, Mesh[]>()
  const bodyByMesh = new WeakMap<Mesh, number>()
  const selection: { overlay: Mesh; owned: boolean }[] = []
  let width = 0
  let height = 0
  let disposed = false

  function draw() {
    if (!disposed && width && height) renderer.render(scene, camera.active)
  }
  const camera = createModelCamera(canvas, cameraSettings, draw)
  camera.update(cameraSettings)
  const observer = new ResizeObserver(([entry]) => {
    width = entry.contentRect.width
    height = entry.contentRect.height
    if (!width || !height) return
    renderer.setSize(width, height, false)
    edges?.resize(width, height)
    camera.resize(width, height)
  })
  observer.observe(host)

  function clearSelection() {
    for (const { overlay, owned } of selection) {
      overlay.removeFromParent()
      if (owned) overlay.geometry.dispose()
    }
    selection.length = 0
    edges?.clear()
  }
  function clearModel() {
    clearSelection()
    edges?.dispose()
    edges = undefined
    bodies.clear()
    if (model) {
      model.removeFromParent()
      disposeObject(model)
      model = undefined
    }
    if (grid) {
      grid.removeFromParent()
      grid.dispose()
      grid = undefined
    }
  }

  function fit() {
    if (!model) return
    const bounds = new Box3().setFromObject(model)
    if (bounds.isEmpty()) return
    const { center, radius } = bounds.getBoundingSphere(new Sphere())
    camera.fit(center, radius)
  }

  function highlight(hit: Intersection<Object3D>) {
    if (!(hit.object instanceof Mesh) || !hit.face) return
    const source = hit.object
    const face = faces.get(source)
    let geometry = source.geometry
    if (!face) {
      const position = source.geometry.getAttribute('position')
      const points = [hit.face.a, hit.face.b, hit.face.c].flatMap((index) =>
        [position.getX(index), position.getY(index), position.getZ(index)])
      geometry = new BufferGeometry()
      geometry.setAttribute('position', new Float32BufferAttribute(points, 3))
    }
    overlayMesh(source, geometry)
    announce(face?.id ? `Face ${face.id}` : face ? `Face ${face.face + 1}`
      : `Triangle ${(hit.faceIndex ?? 0) + 1}`)
  }

  function overlayMesh(source: Mesh, geometry = source.geometry) {
    const overlay = new Mesh(geometry, picked)
    overlay.matrixAutoUpdate = false
    overlay.matrix.copy(source.matrixWorld)
    overlay.renderOrder = 1
    scene.add(overlay)
    selection.push({ overlay, owned: geometry !== source.geometry })
  }

  let pointer: { id: number; x: number; y: number } | undefined
  canvas.addEventListener('pointerdown', (event) => {
    pointer = event.button === 0 && !event.shiftKey && !event.ctrlKey && !event.altKey && !event.metaKey && event.pointerType !== 'touch' ? { id: event.pointerId, x: event.clientX, y: event.clientY } : undefined
  })
  canvas.addEventListener('pointercancel', () => { pointer = undefined })
  canvas.addEventListener('pointerup', (event) => {
    const start = pointer
    pointer = undefined
    if (!model || start?.id !== event.pointerId || Math.hypot(start.x - event.clientX, start.y - event.clientY) > 4) return
    const rect = canvas.getBoundingClientRect()
    if (!rect.width || !rect.height) return
    ray.setFromCamera(new Vector2(
      (event.clientX - rect.left) / rect.width * 2 - 1,
      1 - (event.clientY - rect.top) / rect.height * 2,
    ), camera.active)
    const hit = ray.intersectObject(model, true).find(({ object }) => object instanceof Mesh)
    clearSelection()
    announce('')
    if (mode === 'edge') {
      const distance = hit?.distance ?? Infinity
      const tolerance = camera.unitsPerPixel(hit?.distance) * 8
      const edge = edges?.pick(ray, distance, tolerance)
      if (edge) announce(`Edge ${edge}`)
    } else if (mode === 'body' && hit?.object instanceof Mesh) {
      const body = bodyByMesh.get(hit.object)
      if (body !== undefined) {
        for (const mesh of bodies.get(body) ?? []) overlayMesh(mesh)
        announce(`Body ${body + 1}`)
      }
    } else if (mode === 'face' && hit) highlight(hit)
    draw()
  })

  return {
    fit,
    updateCamera: camera.update,
    setSelectionMode(value: SelectionMode) {
      mode = value
      clearSelection()
      announce('')
      draw()
    },
    async load(bytes: ArrayBuffer, signal: AbortSignal) {
      const gltf = await new GLTFLoader().parseAsync(bytes, '')
      if (disposed || signal.aborted) {
        disposeObject(gltf.scene)
        return
      }
      const bounds = new Box3().setFromObject(gltf.scene)
      if (bounds.isEmpty()) {
        disposeObject(gltf.scene)
        throw new Error('This run did not produce a surface model.')
      }
      const boundary = gltf.userData.gltfExtensions?.KITTYCAD_boundary_representation
      const solidFor = solidFaces(boundary)
      clearModel()
      gltf.scene.traverse((object) => {
        if (!(object instanceof Mesh)) return
        const association = gltf.parser.associations.get(object) as { meshes?: number; primitives?: number } | undefined
        const face = cadFace(gltf.parser.json, boundary, association?.meshes, association?.primitives)
        if (!face) return
        faces.set(object, face)
        const solid = solidFor(face)
        if (solid === undefined) return
        bodyByMesh.set(object, solid)
        if (!bodies.has(solid)) bodies.set(solid, [])
        bodies.get(solid)?.push(object)
      })
      edges = createCadEdges(boundary)
      edges.resize(width, height)
      model = gltf.scene
      const center = bounds.getCenter(new Vector3())
      const span = bounds.getSize(new Vector3()).length()
      grid = new GridHelper(Math.max(span * 2, .0002), 16, 0x65738b, 0x47566b)
      grid.position.set(center.x, bounds.min.y - span * .004, center.z)
      scene.add(model, edges.group, grid)
      announce('')
      fit()
      return { edge: edges.available, body: bodies.size > 0 }
    },
    dispose() {
      disposed = true
      observer.disconnect()
      camera.dispose()
      clearModel()
      picked.dispose()
      renderer.dispose()
      canvas.remove()
    },
  }
}

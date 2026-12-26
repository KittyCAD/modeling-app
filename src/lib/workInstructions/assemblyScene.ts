import type { SolidModel } from '@src/lib/kcl/scene/solidMeshes'
import {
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
  PCFSoftShadowMap,
  PMREMGenerator,
  Scene,
  WebGLRenderer,
} from 'three'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import { toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js'

export function assemblyScene(canvas: HTMLCanvasElement, model: SolidModel) {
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

  function dispose() {
    for (const { mesh, material, edges } of bodies) {
      mesh.geometry.dispose()
      material.dispose()
      edges.geometry.dispose()
      edges.material.dispose()
    }
    key.shadow.dispose()
    lightmap.dispose()
    renderer.dispose()
  }
  return { scene, renderer, bodies, key, dispose }
}

import { lighting, type Lighting } from '@src/lib/studio/lighting'
import { isArray } from '@src/lib/utils'
import {
  Box3,
  Color,
  FloatType,
  type Camera,
  type Material,
  Mesh,
  MeshBasicMaterial,
  type Object3D,
  PlaneGeometry,
  Scene,
  type RenderTarget,
  UnsignedByteType,
  Vector3,
} from 'three'
import { ssaaPass } from 'three/examples/jsm/tsl/display/SSAAPassNode.js'
import { fxaa } from 'three/examples/jsm/tsl/display/FXAANode.js'
import { renderOutput, rtt } from 'three/tsl'
import {
  MeshStandardNodeMaterial,
  type Node,
  PMREMGenerator,
  type WebGPURenderer,
} from 'three/webgpu'

// Bake the softboxes into a filtered HDR environment once per preview.
// Tall strips give turned parts distinct highlights at any viewing angle.
function studioLight(renderer: WebGPURenderer, preset: Lighting) {
  const room = new Scene()
  room.background = new Color(0.058, 0.065, 0.08)
  const plane = new PlaneGeometry()
  const lights: MeshBasicMaterial[] = []
  for (const [x, y, z, w, h, brightness] of lighting[preset]) {
    const material = new MeshBasicMaterial({
      color: new Color(0.96, 1, 1.1).multiplyScalar(brightness),
    })
    lights.push(material)
    const box = new Mesh(plane, material)
    box.position.set(x, y, z)
    box.lookAt(0, 0, 0)
    box.scale.set(w, h, 1)
    room.add(box)
  }
  const pmrem = new PMREMGenerator(renderer)
  try {
    return pmrem.fromScene(room, 0.02, 0.1, 10, { size: 128 })
  } finally {
    pmrem.dispose()
    plane.dispose()
    lights.forEach((light) => light.dispose())
  }
}

export function studioFinish(source: MeshStandardNodeMaterial) {
  // The engine's unstyled gray has roughness 0.7 in visual exports and 1
  // in older GLBs. Leave authored colors and finishes intact.
  const { r, g, b } = source.color
  if (
    r === 0.9 &&
    g === 0.9 &&
    b === 0.9 &&
    source.metalness === 1 &&
    (source.roughness === 0.7 || source.roughness === 1) &&
    source.opacity === 1 &&
    !source.map &&
    !source.metalnessMap &&
    !source.roughnessMap
  ) {
    return { metalness: 0.92, roughness: 0.235 }
  }
  return { metalness: source.metalness, roughness: source.roughness }
}

function studioMaterial(source: Material) {
  if (!(source instanceof MeshStandardNodeMaterial)) return source.clone()
  return Object.assign(
    new MeshStandardNodeMaterial().copy(source),
    studioFinish(source)
  )
}

// Moving a batch into a separate scene loses its ancestors' visibility.
export function visibleFaces(faces: readonly Mesh[], camera?: Camera | null) {
  return faces.filter((face) => {
    if (camera && !camera.layers.test(face.layers)) return false
    for (let node: Object3D | null = face; node; node = node.parent) {
      if (!node.visible) return false
    }
    return isArray(face.material)
      ? face.material.some((material) => material.visible)
      : face.material.visible
  })
}

export class StudioScene extends Scene {
  private readonly light: RenderTarget
  private readonly materials = new Map<Material, Material>()
  private readonly floor = new Mesh(
    new PlaneGeometry(),
    new MeshBasicMaterial()
  )
  private color?: ReturnType<typeof rtt>

  constructor(
    {
      renderer,
      faces,
      camera,
    }: { renderer: WebGPURenderer; faces: readonly Mesh[]; camera: Camera },
    preset: Lighting,
    private readonly onDispose?: () => void
  ) {
    super()
    this.background = new Color().setScalar(1.32)
    this.floor.material.color.copy(this.background)
    this.floor.rotation.x = -Math.PI / 2
    this.light = studioLight(renderer, preset)
    this.environment = this.light.texture
    this.environmentIntensity = 0.96
    this.setFaces(faces, camera)
  }

  // Accumulate 16 subpixel samples for a still. The renderer uses reversed
  // depth, so the sample and destination depth textures must both be floats.
  exportPass(camera: Camera) {
    const scenePass = ssaaPass(this, camera)
    scenePass.sampleLevel = 4
    const depth = scenePass.renderTarget.depthTexture
    if (depth) depth.type = FloatType
    return scenePass
  }

  output(renderer: WebGPURenderer, lit: Node, supersampled: boolean) {
    const result = renderOutput(
      lit,
      renderer.toneMapping,
      renderer.outputColorSpace
    )
    if (supersampled) return result
    this.color?.dispose()
    this.color = rtt(result, null, null, {
      depthBuffer: false,
      type: UnsignedByteType,
    })
    return fxaa(this.color)
  }

  // Share the local renderer's batched geometry, including its transparent face sort.
  setFaces(faces: readonly Mesh[], camera?: Camera | null) {
    this.clear()
    this.materials.forEach((material) => material.dispose())
    this.materials.clear()
    const copy = (source: Material) => {
      let material = this.materials.get(source)
      if (!material) {
        material = studioMaterial(source)
        this.materials.set(source, material)
      }
      return material
    }
    for (const face of visibleFaces(faces, camera)) {
      const material = isArray(face.material)
        ? face.material.map(copy)
        : copy(face.material)
      const mesh = new Mesh(face.geometry, material)
      mesh.layers.mask = face.layers.mask
      mesh.matrixAutoUpdate = false
      mesh.matrix.copy(face.matrix)
      mesh.renderOrder = face.renderOrder
      mesh.onBeforeRender = face.onBeforeRender.bind(face)
      this.add(mesh)
    }
    // A single-sided floor catches soft contact shadows and disappears from below.
    if (!this.children.length) return
    const bounds = new Box3().setFromObject(this)
    const size = bounds.getSize(new Vector3())
    const span = Math.max(size.x, size.y, size.z)
    bounds.getCenter(this.floor.position)
    this.floor.position.y = bounds.min.y - span * 0.023
    this.floor.scale.setScalar(span * 5)
    this.add(this.floor)
  }

  dispose() {
    this.setFaces([])
    this.floor.geometry.dispose()
    this.floor.material.dispose()
    this.color?.dispose()
    this.light.dispose()
    this.onDispose?.()
  }
}

import {
  backgrounds,
  floorGap,
  studioFinish,
  type Appearance,
} from '@src/lib/studio/appearance'
import { studioLighting, type Lighting } from '@src/lib/studio/lighting'
import { isArray } from '@src/lib/utils'
import {
  Box3,
  Color,
  FloatType,
  FrontSide,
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
import {
  checker,
  renderOutput,
  rtt,
  screenCoordinate,
  smoothstep,
  unpremultiplyAlpha,
  uv,
  vec3,
} from 'three/tsl'
import {
  MeshBasicNodeMaterial,
  MeshStandardNodeMaterial,
  MeshPhysicalNodeMaterial,
  type Node,
  PMREMGenerator,
  WebGLBackend,
  type WebGPURenderer,
} from 'three/webgpu'

// Bake the softboxes into a filtered HDR environment once per preview.
// Tall strips give turned parts distinct highlights at any viewing angle.
function studioLight(renderer: WebGPURenderer, preset: Lighting) {
  const { panels, ambient, feather } = studioLighting(preset)
  const room = new Scene()
  room.background = new Color().fromArray(ambient)
  const plane = new PlaneGeometry()
  const lights: MeshBasicNodeMaterial[] = []
  for (const [x, y, z, w, h, brightness] of panels) {
    const material = new MeshBasicNodeMaterial({
      color: new Color(0.96, 1, 1.1).multiplyScalar(brightness),
    })
    if (feather) {
      // Match the rounded panel falloff in studio.wgsl.
      const radius = uv().mul(2).sub(1).abs().pow(4).length().mul(0.92)
      material.opacityNode = smoothstep(feather, 1, radius).oneMinus()
      material.transparent = true
      material.depthWrite = false
    }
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

function studioMaterial(source: Material, preset: Appearance['material']) {
  if (
    !(source instanceof MeshStandardNodeMaterial) ||
    source instanceof MeshPhysicalNodeMaterial
  )
    return source.clone()
  // Strip Modeling's display style and diagnostic backface colors.
  const copy = new MeshStandardNodeMaterial().copy(source)
  const finish = studioFinish(source, preset)
  if (finish !== source) {
    copy.setValues(finish)
    copy.transparent = finish.opacity < 1
  }
  if (copy.transparent) {
    // The engine exports single-sided solids. Apply opacity once per pane.
    copy.side = FrontSide
    copy.depthWrite = false
  }
  return copy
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
    private readonly appearance: Appearance,
    private readonly onDispose?: () => void
  ) {
    super()
    this.background = backgrounds[appearance.background]?.clone() ?? null
    if (this.background) this.floor.material.color.copy(this.background)
    this.floor.rotation.x = -Math.PI / 2
    this.light = studioLight(renderer, appearance.lighting)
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
    if (supersampled && this.background) return result
    if (!supersampled && !this.background) {
      this.backgroundNode ??= vec3(
        checker(screenCoordinate.div(28)).mul(0.16).add(0.55)
      )
    }
    this.color?.dispose()
    this.color = rtt(
      supersampled ? unpremultiplyAlpha(result) : result,
      null,
      null,
      {
        depthBuffer: false,
        type: UnsignedByteType,
      }
    )
    return supersampled ? this.color : fxaa(this.color)
  }

  // The viewport canvas is opaque. Read the straight-alpha RGBA target instead.
  async readTransparent(renderer: WebGPURenderer) {
    const target = this.color?.renderTarget
    if (!target)
      return Promise.reject(new Error('Missing transparent render target.'))
    const { width, height } = target
    const pixels = await renderer.readRenderTargetPixelsAsync(
      target,
      0,
      0,
      width,
      height
    )
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d')
    if (!ctx) return Promise.reject(new Error('Could not create PNG canvas.'))
    const image = ctx.createImageData(width, height)
    if (renderer.backend instanceof WebGLBackend) {
      // WebGL reads rows from the bottom up.
      const stride = width * 4
      for (let y = 0; y < height; y++) {
        image.data.set(
          pixels.subarray(y * stride, (y + 1) * stride),
          (height - 1 - y) * stride
        )
      }
    } else {
      image.data.set(pixels)
    }
    ctx.putImageData(image, 0, 0)
    return canvas
  }

  // Share the local renderer's batched geometry, including its transparent face sort.
  setFaces(faces: readonly Mesh[], camera?: Camera | null) {
    this.clear()
    this.materials.forEach((material) => material.dispose())
    this.materials.clear()
    const copy = (source: Material) => {
      let material = this.materials.get(source)
      if (!material) {
        material = studioMaterial(source, this.appearance.material)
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
    if (!this.children.length || !this.background) return
    const bounds = new Box3().setFromObject(this)
    const size = bounds.getSize(new Vector3())
    const span = Math.max(size.x, size.y, size.z)
    bounds.getCenter(this.floor.position)
    this.floor.position.y = bounds.min.y - span * floorGap
    this.floor.scale.setScalar(span * 12)
    this.add(this.floor)
  }

  dispose() {
    this.setFaces([])
    this.floor.geometry.dispose()
    this.floor.material.dispose()
    this.backgroundNode?.dispose()
    this.color?.dispose()
    this.light.dispose()
    this.onDispose?.()
  }
}

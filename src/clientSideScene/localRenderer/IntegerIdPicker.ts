import { isArray } from '@src/lib/utils'
import {
  type Camera,
  BackSide,
  Color,
  DoubleSide,
  type Material,
  Mesh,
  NearestFilter,
  NoBlending,
  type Object3D,
  RedIntegerFormat,
  Scene,
  UnsignedIntType,
  Vector2,
} from 'three'
import {
  type EdgeSelectionTarget,
  SELECTION_INDEX_ATTRIBUTE,
} from '@src/clientSideScene/localRenderer/EdgeRenderer'
import { EdgeGrowthPass } from '@src/clientSideScene/localRenderer/EdgeGrowthPass'
import {
  type DrawnFaces,
  FACE_INDEX_ATTRIBUTE,
} from '@src/clientSideScene/localRenderer/faceBatches'
import {
  colorizePickBuffer,
  type PickBufferSnapshot,
} from '@src/clientSideScene/localRenderer/pickBufferDebug'
import {
  annotationSelectionId,
  EdgeTargetType,
  selectionTargetId,
  selectionTypeTag,
} from '@src/clientSideScene/localRenderer/selectionId'
import { fieldMarchHit } from '@src/clientSideScene/localRenderer/implicit/field'
import { LineSegments2 } from 'three/examples/jsm/lines/webgpu/LineSegments2.js'
import {
  attribute,
  float,
  outputStruct,
  select,
  uint,
  uniform,
  varying,
  vec4,
} from 'three/tsl'
import {
  Line2NodeMaterial,
  NodeMaterial,
  RenderTarget,
  WebGLBackend,
  type Node,
  type WebGPURenderer,
} from 'three/webgpu'

// Rasterize thin seeds; EdgeGrowthPass supplies the selection radius.
const PICK_SEED_WIDTH_PX = 2

// The ID of whatever can't be picked: occluders, line segments that aren't
// targets, and the background, which clears to 0. targetById[0] is null to match.
const NO_TARGET_ID = 0

type LineTargets = { source: LineSegments2; targets: EdgeSelectionTarget[] }
/** Faces drawn in batches. Every face gets an ID, but only targets are picked. */
type FaceTargets = {
  blockers?: Mesh[]
  drawn: DrawnFaces
  isTarget: (face: Mesh) => boolean
}

export type IntegerIdPickResult = {
  target: Mesh | null
  // The targets changed while the ID was being read back.
  stale: boolean
  fieldPixelNdc?: [number, number]
}

export interface PickBufferIO {
  render(target: RenderTarget, camera: Camera): void
  read: WebGPURenderer['readRenderTargetPixelsAsync']
}

export class IntegerIdPicker {
  private readonly renderer: WebGPURenderer
  private readonly scene = new Scene()
  private readonly drawingBufferSize = new Vector2()
  private readonly materials = new Set<Material>()
  private readonly sourceByProxy = new Map<Mesh, Mesh>()
  private targetById: Array<Mesh | null> = [null]
  private renderTarget: RenderTarget | null = null

  private growthPass: EdgeGrowthPass | null = null
  private grownTarget: RenderTarget | null = null

  private edgeObject: LineSegments2 | null = null
  private readonly growthSeeds = new Set<Mesh>()
  private edgesVisible = true
  private dirty = true
  private version = 0
  private fieldBodies = false

  readonly buffer: PickBufferIO = {
    render: (target, camera) => this.renderIdBuffer(target, camera),
    read: (...args) => this.renderer.readRenderTargetPixelsAsync(...args),
  }

  constructor(renderer: WebGPURenderer) {
    this.renderer = renderer
    this.scene.background = new Color(0)
  }

  // three.js can neither clear nor read back an integer render target on its
  // WebGL backend, so there the ID is packed into the bytes of an RGBA one.
  private get packsIdsIntoColor() {
    return this.renderer.backend instanceof WebGLBackend
  }

  private idOutput(id: Node<'uint'>) {
    if (!this.packsIdsIntoColor) {
      // Preserve integer output instead of NodeMaterial's default vec4 conversion.
      return outputStruct(id)
    }
    const byte = (shift: number) =>
      float(id.shiftRight(uint(shift)).bitAnd(uint(255))).div(255)
    return vec4(byte(0), byte(8), byte(16), 1)
  }

  /** A body-only picker for a displayed field scene with no selection GLB. */
  setFieldBodies(bodies: Mesh[], isTarget: (body: Mesh) => boolean) {
    this.clearModel()
    const pickId = uniform(0, 'uint').onObjectUpdate(
      ({ object }) => object?.userData.pickId
    )
    const byField = new Map<Node<'vec4'> | undefined, NodeMaterial>()
    for (const [index, body] of bodies.entries()) {
      const hit = fieldMarchHit(body)
      if (!hit && !body.userData.implicitSurfaceMesh) {
        // An incomplete set would allow picks through omitted geometry.
        this.clearModel()
        return
      }
      let material = byField.get(hit)
      if (!material) {
        material = new NodeMaterial()
        material.blending = NoBlending
        material.toneMapped = false
        if (hit) {
          material.side = BackSide
          const exhausted = hit.w.lessThan(0)
          // March misses discard. Exhausted rays block at the near end of
          // the reversed depth buffer because the nearest hit is unknown.
          material.depthNode = exhausted.select(1, hit.w)
          material.fragmentNode = this.idOutput(
            exhausted.select(uint(0), pickId)
          )
        } else {
          // A tessellated field has ordinary depth and one owner per body.
          material.side = DoubleSide
          material.fragmentNode = this.idOutput(pickId)
        }
        this.materials.add(material)
        byField.set(hit, material)
      }
      const proxy = body.clone(false)
      proxy.material = material
      proxy.matrixAutoUpdate = false
      proxy.renderOrder = index + 1
      // Keep every field body as a depth occluder, including unresolved owners.
      proxy.userData.pickId =
        this.targetById.push(isTarget(body) ? body : null) - 1
      this.sourceByProxy.set(proxy, body)
      this.scene.add(proxy)
    }
    this.fieldBodies = true
  }

  // Each allowed target gets a copy of its mesh, which draws that target's unique ID.
  // Other model meshes all share NO_TARGET_ID, they block picks behind them but can't be picked themselves. Excluded regions are skipped, because they're invisible.
  // Edges and sketch lines are added only if they were passed in depending on the filter
  // Batched faces are drawn from their batches, each vertex with its face's ID.
  // Share geometry; only the small ID materials and scene nodes are owned here.
  setTargets(
    targets: Mesh[],
    occluder: Object3D | null,
    edges?: LineTargets,
    sketchLines?: LineTargets,
    faces?: FaceTargets
  ) {
    this.clearModel()
    // Share materials by depth bias. The ID is set per proxy mesh,
    // as it is drawn.
    const pickId = uniform(0, 'uint').onObjectUpdate(
      ({ object }) => object?.userData.pickId
    )
    const createMaterial = (factor: number, units: number) => {
      const material = new NodeMaterial()
      material.fragmentNode = this.idOutput(pickId)
      material.side = DoubleSide
      material.blending = NoBlending
      material.toneMapped = false
      material.polygonOffset = true
      material.polygonOffsetFactor = factor
      material.polygonOffsetUnits = units
      this.materials.add(material)
      return material
    }
    const addProxy = (source: Mesh, material: NodeMaterial, id: number) => {
      const proxy = source.clone(false)
      proxy.material = material
      proxy.userData.pickId = id
      proxy.matrixAutoUpdate = false
      this.sourceByProxy.set(proxy, source)
      this.scene.add(proxy)
    }
    const materialsByBias = new Map<string, NodeMaterial>()
    const addMesh = (source: Mesh, id: number) => {
      const { factor, units } = depthBias(source)
      const key = `${factor}:${units}`
      let material = materialsByBias.get(key)
      if (!material) {
        material = createMaterial(factor, units)
        materialsByBias.set(key, material)
      }
      addProxy(
        source,
        material,
        isAnnotation(source) ? annotationSelectionId(id) : id
      )
    }
    const targetSet = new Set(targets)
    // Add "hit blockers" which have NO_TARGET_ID, they cannot be selected but
    // block objects behind them from being selected.
    occluder?.traverseVisible((object) => {
      if (
        object instanceof Mesh &&
        // Lines sit on the faces, so as blockers they'd make clicks near a face's edge miss.
        // Pickable lines are added by addLines: same geometry, drawn wide with their IDs.
        !(object instanceof LineSegments2) &&
        // Regions aren't drawn, so they mustn't block what's visible behind them
        !object.userData.isSketchRegion &&
        // already pickable, the next loop will add it, no need to add it twice.
        !targetSet.has(object)
      ) {
        addMesh(object, NO_TARGET_ID)
      }
    })
    for (const target of targets) {
      addMesh(target, this.targetById.push(target) - 1)
    }
    if (faces) {
      // Missing CAD topology still occludes faces behind the visible mesh.
      for (const blocker of faces.blockers ?? []) {
        addMesh(blocker, NO_TARGET_ID)
      }
      // Faces that aren't targets still get IDs, which map to null like
      // NO_TARGET_ID, so they block picks behind them.
      const faceIdBase = this.targetById.length
      for (const face of faces.drawn.faces) {
        this.targetById.push(faces.isTarget(face) ? face : null)
      }
      // A uniform rather than a constant, so the shader stays the same when
      // the number of targets before the faces changes.
      const faceIndex = attribute(
        FACE_INDEX_ATTRIBUTE,
        'uint'
      ) as unknown as Node<'uint'>
      const faceId = varying(uniform(faceIdBase, 'uint').add(faceIndex))
      const faceMaterialsByBias = new Map<string, NodeMaterial>()
      for (const batch of faces.drawn.batches) {
        const { factor, units } = depthBias(batch)
        const key = `${factor}:${units}`
        let material = faceMaterialsByBias.get(key)
        if (!material) {
          material = createMaterial(factor, units)
          material.fragmentNode = this.idOutput(faceId)
          faceMaterialsByBias.set(key, material)
        }
        addProxy(batch, material, NO_TARGET_ID)
      }
      const unbatched = new Set(faces.drawn.unbatched)
      faces.drawn.faces.forEach((face, index) => {
        if (unbatched.has(face)) {
          addMesh(
            face,
            faces.isTarget(face) ? faceIdBase + index : NO_TARGET_ID
          )
        }
      })
    }
    if (edges) {
      this.edgeObject = this.addLines(edges, EdgeTargetType.BodyEdge)
      if (this.edgeObject) {
        this.edgeObject.visible = this.edgesVisible
      }
    }
    if (sketchLines) {
      this.addLines(sketchLines, EdgeTargetType.SketchLine)
    }
  }

  // One batch of lines, each segment drawn with its target ID. The lines are
  // drawn from the source's geometry, which is not ours to dispose: disposing a
  // geometry destroys the GPU buffers of all its attributes.
  private addLines(
    { source, targets }: LineTargets,
    targetType: EdgeTargetType
  ) {
    // The source numbers its targets from 1, in this order.
    const idBeforeFirstTarget = this.targetById.length - 1
    for (const { object } of targets) {
      this.targetById.push(object)
    }
    const segmentCount =
      source.geometry.getAttribute('instanceStart')?.count ?? 0
    if (segmentCount === 0) {
      return null
    }

    const material = new Line2NodeMaterial({
      linewidth: PICK_SEED_WIDTH_PX,
    })
    material.worldUnits = false
    material.alphaToCoverage = false
    material.depthTest = true
    material.depthWrite = true
    material.transparent = false
    material.blending = NoBlending
    material.toneMapped = false
    // In front of sketch regions too, which are offset in front of faces.
    material.polygonOffset = true
    material.polygonOffsetFactor = -3
    material.polygonOffsetUnits = -3
    const selectionIndex = attribute(
      SELECTION_INDEX_ATTRIBUTE,
      'uint'
    ) as unknown as Node<'uint'>
    // A uniform rather than a constant, so the shader stays the same when the
    // number of targets before this batch changes.
    const selectionId = select(
      selectionIndex.equal(uint(0)),
      uint(NO_TARGET_ID),
      uniform(idBeforeFirstTarget, 'uint')
        .add(selectionIndex)
        .bitOr(uint(selectionTypeTag(targetType)))
    )
    material.outputNode = this.idOutput(varying(selectionId))
    const object = new LineSegments2(source.geometry, material)
    if (targets.length > 0) this.growthSeeds.add(object)
    object.frustumCulled = false
    object.renderOrder = 2
    this.sourceByProxy.set(object, source)
    this.materials.add(material)
    this.scene.add(object)
    return object
  }

  setEdgesVisible(visible: boolean) {
    this.edgesVisible = visible
    if (this.edgeObject) {
      this.edgeObject.visible = visible
    }
    this.invalidate()
  }

  invalidate() {
    this.dirty = true
    this.version += 1
  }

  async pick(
    {
      x,
      y,
      streamWidth,
      streamHeight,
      camera,
    }: {
      x: number
      y: number
      streamWidth: number
      streamHeight: number
      camera: Camera
    },
    buffer = this.buffer
  ): Promise<IntegerIdPickResult | null> {
    if (
      streamWidth <= 0 ||
      streamHeight <= 0 ||
      this.scene.children.length === 0
    ) {
      return null
    }

    const target = this.ensureRenderTarget()

    // [x, y] are the coords in the "stream", which is the video element
    // that still exists even when local renderer is used.
    // getNormalisedCoordinates turns mouse events into stream coordinates, but
    // local renderer is hijacking/getting the command so we have to turn them
    // back into renderer coordinates
    const clampPixel = (value: number, size: number) =>
      Math.max(0, Math.min(value, size - 1))
    const readbackPixelX = clampPixel(
      Math.floor((x / streamWidth) * target.width),
      target.width
    )
    const readbackPixelY = clampPixel(
      Math.floor((y / streamHeight) * target.height),
      target.height
    )

    const version = this.version
    const targetById = this.targetById

    if (this.fieldBodies) {
      // Use the normal projection and raster sample, but march only this pixel.
      // Equal-depth owners can win in either order. A disagreement is a miss.
      const readField = (reverse: boolean) => {
        target.scissor.set(readbackPixelX, readbackPixelY, 1, 1)
        target.scissorTest = true
        if (reverse) {
          this.scene.children.forEach((proxy) => {
            proxy.renderOrder *= -1
          })
        }
        try {
          this.renderIdBuffer(target, camera)
        } finally {
          target.scissorTest = false
          if (reverse) {
            this.scene.children.forEach((proxy) => {
              proxy.renderOrder *= -1
            })
          }
        }
        return buffer.read(target, readbackPixelX, readbackPixelY, 1, 1)
      }
      const first = decodeSelectionId(await readField(false), 0, false)
      if (version !== this.version) return { target: null, stale: true }
      if (!targetById[first]) return { target: null, stale: false }
      const second = decodeSelectionId(await readField(true), 0, false)
      const stale = version !== this.version
      if (stale || first !== second) return { target: null, stale }
      return {
        target: targetById[first],
        stale: false,
        fieldPixelNdc: [
          (2 * (readbackPixelX + 0.5)) / target.width - 1,
          1 - (2 * (readbackPixelY + 0.5)) / target.height,
        ],
      }
    }

    if (this.dirty) {
      buffer.render(target, camera)
    }

    const pixels = await buffer.read(
      this.grownTarget ?? target,
      readbackPixelX,
      this.packsIdsIntoColor
        ? target.height - 1 - readbackPixelY
        : readbackPixelY,
      1,
      1
    )
    const selectionId = selectionTargetId(
      decodeSelectionId(pixels, 0, this.packsIdsIntoColor)
    )
    const stale = version !== this.version

    return {
      target: stale ? null : (targetById[selectionId] ?? null),
      stale,
    }
  }

  async captureDebugBuffer(camera: Camera): Promise<PickBufferSnapshot | null> {
    if (this.scene.children.length === 0) return null
    const target = this.ensureRenderTarget()
    if (this.dirty || this.fieldBodies) this.renderIdBuffer(target, camera)
    const version = this.version
    const read = async (source: RenderTarget) => {
      const pixels = await this.renderer.readRenderTargetPixelsAsync(
        source,
        0,
        0,
        target.width,
        target.height
      )
      return version === this.version
        ? colorizePickBuffer(
            pixels,
            target.width,
            target.height,
            this.packsIdsIntoColor
          )
        : null
    }
    const grownTarget = this.grownTarget
    const pixels = await read(grownTarget ?? target)
    if (!pixels || version !== this.version) return null
    const seedPixels = grownTarget ? await read(target) : pixels
    if (!seedPixels || version !== this.version) return null
    return {
      width: target.width,
      height: target.height,
      pixels,
      seedPixels,
    }
  }

  clearModel() {
    this.sourceByProxy.clear()
    this.scene.clear()
    this.edgeObject = null
    this.growthSeeds.clear()
    this.grownTarget = null
    this.targetById = [null]
    this.fieldBodies = false
    this.materials.forEach((material) => {
      material.dispose()
    })
    this.materials.clear()
    this.invalidate()
  }

  dispose() {
    this.clearModel()
    this.renderTarget?.dispose()
    this.growthPass?.dispose()
    this.growthPass = null
    this.renderTarget = null
  }

  private ensureRenderTarget() {
    this.renderer.getDrawingBufferSize(this.drawingBufferSize)
    const width = Math.max(1, Math.floor(this.drawingBufferSize.x))
    const height = Math.max(1, Math.floor(this.drawingBufferSize.y))

    if (!this.renderTarget) {
      this.renderTarget = new RenderTarget(width, height, {
        ...(this.packsIdsIntoColor
          ? {}
          : { format: RedIntegerFormat, type: UnsignedIntType }),
        minFilter: NearestFilter,
        magFilter: NearestFilter,
        depthBuffer: true,
        stencilBuffer: false,
        samples: 0,
      })
      this.renderTarget.texture.name = 'local-renderer-selection-ids'
      this.invalidate()
    } else if (
      this.renderTarget.width !== width ||
      this.renderTarget.height !== height
    ) {
      this.renderTarget.setSize(width, height)
      this.growthPass?.resize(width, height)
      this.invalidate()
    }

    return this.renderTarget
  }

  private renderIdBuffer(target: RenderTarget, camera: Camera) {
    let growLines = false
    for (const [proxy, source] of this.sourceByProxy) {
      source.updateWorldMatrix(true, false)
      proxy.matrix.copy(source.matrixWorld)
      proxy.layers.mask = source.layers.mask
      proxy.visible = true
      source.traverseAncestors((parent) => {
        if (!parent.visible) proxy.visible = false
      })
      proxy.visible &&=
        source.visible && (proxy !== this.edgeObject || this.edgesVisible)
      if (
        this.growthSeeds.has(proxy) &&
        proxy.visible &&
        camera.layers.test(proxy.layers)
      ) {
        growLines = true
      }
    }
    const previousTarget = this.renderer.getRenderTarget()
    const previousAutoClear = this.renderer.autoClear
    this.renderer.autoClear = true
    this.renderer.setRenderTarget(target)
    this.renderer.render(this.scene, camera)
    this.grownTarget = null
    if (growLines) {
      this.growthPass ??= new EdgeGrowthPass(
        this.renderer,
        target,
        target.width,
        target.height,
        this.packsIdsIntoColor,
        (id) => this.idOutput(id)
      )
      const bounds = this.renderer.domElement.getBoundingClientRect()
      this.growthPass.render(bounds.width, bounds.height)
      this.grownTarget = this.growthPass.target
    }
    this.renderer.setRenderTarget(previousTarget)
    this.renderer.autoClear = previousAutoClear
    this.dirty = false
  }
}

// Reference planes use -1. Keep regions ahead of their support planes,
// and lines ahead of regions, even when the source offsets are copied.
// Annotation labels too: their rectangles are offset behind their glyphs,
// which can lie in a face's plane.
function depthBias(source: Mesh) {
  if (source.userData.isSketchRegion === true || isAnnotation(source)) {
    return { factor: -2, units: -2 }
  }
  const material = isArray(source.material)
    ? source.material[0]
    : source.material
  return material.polygonOffset
    ? {
        factor: material.polygonOffsetFactor,
        units: material.polygonOffsetUnits,
      }
    : { factor: 0, units: 0 }
}

// Annotation label rectangles carry their annotation's ID.
function isAnnotation(source: Mesh) {
  return typeof source.userData.annotationId === 'string'
}

function decodeSelectionId(
  pixels: ArrayLike<number>,
  index: number,
  packed: boolean
) {
  return packed
    ? (pixels[index] ?? 0) |
        ((pixels[index + 1] ?? 0) << 8) |
        ((pixels[index + 2] ?? 0) << 16)
    : Number(pixels[index] ?? 0)
}

import type {
  ArtifactPoint3d,
  GdtAnnotationDefinition,
  GdtLeaderPosition,
  GdtTarget,
} from '@rust/kcl-lib/bindings/Artifact'
import type { KITTYCAD_GLTF } from '@src/clientSideScene/localRenderer/KITTYCAD_GLTF'
import {
  type AttachmentResolver,
  BrepAttachmentResolver,
} from '@src/clientSideScene/localRenderer/mbd/attachment'
import {
  type MbdFont,
  type MeasureText,
  loadMbdFont,
} from '@src/clientSideScene/localRenderer/mbd/font'
import {
  type MbdDot,
  type MbdLabel,
  type MbdLayout,
  type MbdLine,
  layoutControlText,
  layoutDatum,
  layoutInlineTag,
} from '@src/clientSideScene/localRenderer/mbd/layout'
import type { ArtifactGraph } from '@src/lang/wasm'
import { type ResolvedTheme, Themes } from '@src/lib/theme'
import { reportRejection } from '@src/lib/trap'
import { baseUnitToMm } from '@src/lib/utils'
import {
  Box3,
  type Camera,
  Color,
  DoubleSide,
  Group,
  Matrix4,
  Mesh,
  type Object3D,
  OrthographicCamera,
  PlaneGeometry,
  Sprite,
  Vector3,
} from 'three'
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js'
import { LineSegments2 } from 'three/examples/jsm/lines/webgpu/LineSegments2.js'
import { float, step, uv, vec3 } from 'three/tsl'
import {
  Line2NodeMaterial,
  MeshBasicNodeMaterial,
  PointsNodeMaterial,
} from 'three/webgpu'

// Layouts are in millimeters; the glTF scene is in meters.
const MM_TO_M = 1 / 1000
// The engine hides an annotation when its plane is this close to edge-on.
const MIN_VIEW_NORMAL_Z = 0.05
// Label rectangles come first and only write depth, so a label hides the
// glyphs, lines and dots behind it, whichever is drawn first. Both come after
// body edges, which use 2.
const LABEL_BOX_RENDER_ORDER = 3
const RENDER_ORDER = 4
// Around a label's glyphs, in font pixels.
const LABEL_BOX_PADDING_PX = 4

type AnnotationToDraw = { id: string; definition: GdtAnnotationDefinition }
// Where the layout's origin goes: a point on the target, or a fixed point in
// engine space.
type Attachment =
  | { target: GdtTarget; position: GdtLeaderPosition }
  | { point: ArtifactPoint3d }
type PlacedLayout = { layout: MbdLayout; attachment: Attachment }
// The parts of an annotation that share a depth bias, in millimeters.
type DepthLayer = { object: Group; depthBias: number }
type DrawnAnnotation = {
  object: Group
  // The attachment point and the frame plane's normal, in glTF world space.
  anchor: Vector3
  normal: Vector3
  // Scaling the annotation's solid also scales its frame plane's axes. Only
  // their lengths are kept: a nonuniform scale at an angle to the frame skews
  // it in the engine, but not here.
  axisScale: Vector3
  layers: DepthLayer[]
}

// Draws GD&T annotations from their artifact definitions, without the engine's
// MBD meshes. Datums, control frames, annotation text and notes so far.
export class MbdRenderer {
  private readonly group = new Group()
  private readonly color: Color
  private readonly textMaterial: MeshBasicNodeMaterial
  // Depth only, and pushed back so the label's own glyphs pass the depth test.
  private readonly labelBoxMaterial = new MeshBasicNodeMaterial({
    colorWrite: false,
    side: DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 1,
  })
  private readonly lineMaterials = new Map<number, Line2NodeMaterial>()
  private readonly dotMaterials = new Map<number, PointsNodeMaterial>()
  private resolver: AttachmentResolver | undefined
  private annotations: DrawnAnnotation[] = []
  // Lets clear() and newer updates discard an update still waiting for the font.
  private version = 0

  constructor(theme: ResolvedTheme) {
    this.group.name = 'mbd_annotations'
    this.color = annotationColor(theme)
    this.textMaterial = new MeshBasicNodeMaterial({
      color: this.color,
      side: DoubleSide,
    })
  }

  addTo(parent: Object3D) {
    parent.add(this.group)
  }

  // When a new GLB is accepted: build the face lookup from the B-rep.
  setGeometry(gltf: KITTYCAD_GLTF) {
    this.resolver = BrepAttachmentResolver.fromGltf(gltf)
  }

  // Read the annotations, find their anchors in that lookup, lay them out and
  // build the meshes. Never rejects, so annotations can't fail a model load.
  async update(
    artifacts: ArtifactGraph,
    defaultView: Record<string, boolean>
  ): Promise<void> {
    const version = ++this.version
    const annotations = getAnnotationsToDraw(artifacts, defaultView)
    if (annotations.length === 0) {
      this.removeAnnotations()
      return
    }
    let font: MbdFont
    try {
      font = await loadMbdFont()
    } catch (error) {
      reportRejection(error)
      return
    }
    if (version === this.version) {
      this.removeAnnotations()
      // One annotation that can't be drawn doesn't stop the others.
      for (const { id, definition } of annotations) {
        try {
          this.build(id, definition, font, artifacts)
        } catch (error) {
          reportRejection(error)
        }
      }
    }
  }

  // Hides annotations seen edge-on, like the engine, and applies the
  // engine's depth biases. Call before fitting the camera's depth range.
  updateView(camera: Camera) {
    const viewNormal = new Vector3()
    const eye = new Vector3().setFromMatrixPosition(camera.matrixWorld)
    for (const { object, anchor, normal, axisScale, layers } of this
      .annotations) {
      viewNormal.copy(normal).transformDirection(camera.matrixWorldInverse)
      object.visible = Math.abs(viewNormal.z) >= MIN_VIEW_NORMAL_Z
      const sceneScale = engineSceneScale(anchor.distanceTo(eye) / MM_TO_M)
      for (const layer of layers) {
        layer.object.position.copy(anchor)
        const scale = pullTowardCamera(
          layer.object.position,
          camera,
          layer.depthBias * sceneScale * MM_TO_M
        )
        layer.object.scale.copy(axisScale).multiplyScalar(MM_TO_M * scale)
      }
    }
  }

  setTheme(theme: ResolvedTheme) {
    this.color.copy(annotationColor(theme))
    for (const material of this.materials()) {
      material.color.copy(this.color)
    }
  }

  // In glTF world space.
  getBounds(): Box3 {
    return new Box3().setFromObject(this.group)
  }

  clear() {
    this.version++
    this.resolver = undefined
    this.removeAnnotations()
  }

  dispose() {
    this.clear()
    this.group.removeFromParent()
    for (const material of this.materials()) {
      material.dispose()
    }
  }

  private build(
    id: string,
    definition: GdtAnnotationDefinition,
    font: MbdFont,
    artifacts: ArtifactGraph
  ) {
    const placed = layoutAnnotation(definition, font.measure, artifacts)
    const anchor = placed && this.attachmentPoint(placed.attachment)
    if (!placed || !anchor) {
      return
    }
    const xAxis = gltfVector(definition.plane.xAxis)
    const yAxis = gltfVector(definition.plane.yAxis)
    const axisScale = new Vector3(xAxis.length(), yAxis.length(), 1)
    xAxis.normalize()
    yAxis.normalize()
    const normal = new Vector3().crossVectors(xAxis, yAxis).normalize()
    const layers = new Map<number, Group>()
    for (const line of placed.layout.lines) {
      getLayer(layers, line.depthBias).add(this.createLine(line))
    }
    for (const dot of placed.layout.dots) {
      getLayer(layers, dot.depthBias).add(this.createDot(dot))
    }
    for (const label of placed.layout.labels) {
      getLayer(layers, label.depthBias).add(this.createLabel(label, font))
    }
    const object = new Group()
    object.name = id
    const rotation = new Matrix4().makeBasis(xAxis, yAxis, normal)
    for (const layer of layers.values()) {
      layer.quaternion.setFromRotationMatrix(rotation)
      layer.position.copy(anchor)
      layer.scale.copy(axisScale).multiplyScalar(MM_TO_M)
      object.add(layer)
    }
    this.group.add(object)
    this.annotations.push({
      object,
      anchor,
      normal,
      axisScale,
      layers: [...layers].map(([depthBias, layer]) => ({
        object: layer,
        depthBias,
      })),
    })
  }

  // In glTF world space.
  private attachmentPoint(attachment: Attachment) {
    if ('point' in attachment) {
      return gltfPoint(attachment.point)
    }
    return this.resolver?.resolve(attachment.target, attachment.position)
  }

  private createLine({ points, widthPx }: MbdLine) {
    const positions = points
      .slice(1)
      .flatMap((point, i) => [...points[i], 0, ...point, 0])
    const geometry = new LineSegmentsGeometry().setPositions(positions)
    const line = new LineSegments2(geometry, this.lineMaterial(widthPx))
    line.renderOrder = RENDER_ORDER
    return line
  }

  private createDot({ position, sizePx }: MbdDot) {
    const sprite = new Sprite(this.dotMaterial(sizePx))
    sprite.position.set(position[0], position[1], 0)
    sprite.frustumCulled = false
    sprite.renderOrder = RENDER_ORDER
    return sprite
  }

  private createLabel(label: MbdLabel, font: MbdFont) {
    const geometry = font.geometry(
      label.text,
      label.pointSize,
      label.alignX,
      label.alignY
    )
    const glyphs = new Mesh(geometry, this.textMaterial)
    glyphs.renderOrder = RENDER_ORDER
    const object = new Group()
    object.add(glyphs)
    geometry.computeBoundingBox()
    const bounds = geometry.boundingBox
    if (bounds && !bounds.isEmpty()) {
      object.add(this.createLabelBox(bounds))
    }
    object.position.set(label.position[0], label.position[1], 0)
    object.scale.setScalar(label.pixelSize)
    return object
  }

  // The glyphs' bounds with a small padding.
  private createLabelBox({ min, max }: Box3) {
    const width = max.x - min.x + 2 * LABEL_BOX_PADDING_PX
    const height = max.y - min.y + 2 * LABEL_BOX_PADDING_PX
    const geometry = new PlaneGeometry(width, height)
    geometry.translate((min.x + max.x) / 2, (min.y + max.y) / 2, 0)
    const box = new Mesh(geometry, this.labelBoxMaterial)
    box.renderOrder = LABEL_BOX_RENDER_ORDER
    return box
  }

  private lineMaterial(widthPx: number) {
    let material = this.lineMaterials.get(widthPx)
    if (!material) {
      material = new Line2NodeMaterial({
        color: this.color,
        linewidth: widthPx,
      })
      material.worldUnits = false
      this.lineMaterials.set(widthPx, material)
    }
    return material
  }

  private dotMaterial(sizePx: number) {
    let material = this.dotMaterials.get(sizePx)
    if (!material) {
      material = new PointsNodeMaterial({
        color: this.color,
        sizeAttenuation: false,
      })
      material.sizeNode = float(sizePx)
      // The sprite's own position places the dot.
      material.positionNode = vec3(0)
      // Round, like the engine's point sprites.
      material.opacityNode = step(uv().sub(0.5).length(), 0.5)
      material.alphaTest = 0.5
      this.dotMaterials.set(sizePx, material)
    }
    return material
  }

  private materials() {
    return [
      this.textMaterial,
      this.labelBoxMaterial,
      ...this.lineMaterials.values(),
      ...this.dotMaterials.values(),
    ]
  }

  private removeAnnotations() {
    for (const { object } of this.annotations) {
      object.removeFromParent()
      // Sprites share one geometry, so only dispose lines and text.
      object.traverse((child) => {
        if (child instanceof Mesh || child instanceof LineSegments2) {
          child.geometry.dispose()
        }
      })
    }
    this.annotations = []
  }
}

// Deleted annotations are not in the default view, so they are skipped by
// their consumed flag. In the default view, true means hidden.
function getAnnotationsToDraw(
  artifacts: ArtifactGraph,
  defaultView: Record<string, boolean>
): AnnotationToDraw[] {
  const annotations: AnnotationToDraw[] = []
  for (const artifact of artifacts.values()) {
    if (
      artifact.type === 'gdtAnnotation' &&
      !artifact.consumed &&
      artifact.definition &&
      defaultView[artifact.id] !== true
    ) {
      annotations.push({ id: artifact.id, definition: artifact.definition })
    }
  }
  return annotations
}

function layoutAnnotation(
  definition: GdtAnnotationDefinition,
  measure: MeasureText,
  artifacts: ArtifactGraph
): PlacedLayout | undefined {
  const { kind } = definition
  if (kind.type === 'featureControl') {
    const layout =
      layoutDatum(definition, kind, measure) ??
      layoutControlText(definition, kind)
    if (layout) {
      const attachment = { target: kind.target, position: kind.leaderPosition }
      return { layout, attachment }
    }
  }
  if (kind.type === 'featureTag') {
    // The engine draws a tag on a plane inline, at the plane's origin. KCL only
    // makes tags that way, for notes, whose target is their frame plane.
    const target =
      kind.target.type === 'entity' ? artifacts.get(kind.target.id) : undefined
    if (target?.type === 'plane' || target?.type === 'planeOfFace') {
      const layout = layoutInlineTag(definition, kind)
      return { layout, attachment: { point: definition.plane.origin } }
    }
  }
  return undefined
}

// Camera::calculateDepthBias multiplies a bias by the scene scale, which
// Scene::updateSceneScale steps by decades of camera distance: 1 from 20 mm to
// 200 mm, 10 up to 2 m, 100 up to 20 m, and so on.
function engineSceneScale(cameraDistanceMm: number) {
  const decade = Math.floor(Math.log10(cameraDistanceMm / 20))
  return 10 ** Math.min(Math.max(decade, -3), 3)
}

function getLayer(layers: Map<number, Group>, depthBias: number) {
  let layer = layers.get(depthBias)
  if (!layer) {
    layer = new Group()
    layers.set(depthBias, layer)
  }
  return layer
}

// The engine's depth bias, as geometry: moves a point the given distance
// toward the camera without changing where it shows on screen. That is toward
// the eye for a perspective camera, and against the view direction for an
// orthographic one. Returns the scale that keeps an object at the point the
// same size on screen.
function pullTowardCamera(
  point: Vector3,
  camera: Camera,
  distance: number
): number {
  if (camera instanceof OrthographicCamera) {
    const toCamera = camera.getWorldDirection(new Vector3()).negate()
    point.addScaledVector(toCamera, distance)
    return 1
  }
  const eye = new Vector3().setFromMatrixPosition(camera.matrixWorld)
  const eyeDistance = point.distanceTo(eye)
  if (eyeDistance > distance) {
    const fraction = distance / eyeDistance
    point.lerp(eye, fraction)
    return 1 - fraction
  }
  return 1
}

// Engine space is Z up; glTF is Y up.
function gltfVector({ x, y, z }: ArtifactPoint3d) {
  return new Vector3(x, z, -y)
}

// To glTF meters, from the point's units or millimeters.
function gltfPoint({ x, y, z, units }: ArtifactPoint3d) {
  const toMm = units ? baseUnitToMm(units) : 1
  return new Vector3(x, z, -y).multiplyScalar(toMm * MM_TO_M)
}

// The engine draws annotations white, inverted in light mode.
function annotationColor(theme: ResolvedTheme) {
  return new Color(theme === Themes.Light ? 0x000000 : 0xffffff)
}

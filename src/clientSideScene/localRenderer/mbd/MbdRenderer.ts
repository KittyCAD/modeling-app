import type {
  ArtifactPlaneInfo,
  ArtifactPoint3d,
  GdtAnnotationDefinition,
  GdtDimension,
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
  type MbdTriangle,
  type Vec3,
  layoutControlText,
  layoutDatum,
  layoutDimension,
  layoutInlineTag,
} from '@src/clientSideScene/localRenderer/mbd/layout'
import type { ArtifactGraph } from '@src/lang/wasm'
import {
  SKETCH_HIGHLIGHT_COLOR,
  SKETCH_SELECTION_COLOR,
} from '@src/lib/constants'
import { type ResolvedTheme, Themes } from '@src/lib/theme'
import { reportRejection } from '@src/lib/trap'
import { baseUnitToMm } from '@src/lib/utils'
import {
  Box3,
  BufferGeometry,
  type Camera,
  Color,
  DoubleSide,
  Float32BufferAttribute,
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
import { step, uniform, uv, vec3 } from 'three/tsl'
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
// Selection wins over hover, like the rest of the renderer.
type Highlight = 'none' | 'hover' | 'selection'
type DrawnAnnotation = {
  id: string
  object: Group
  // The label rectangles, which make the annotation pickable.
  pickTargets: Mesh[]
  highlight: Highlight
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
  private readonly palettes: Record<Highlight, AnnotationMaterials>
  // Depth only, and pushed back so the label's own glyphs pass the depth test.
  private readonly labelBoxMaterial = new MeshBasicNodeMaterial({
    colorWrite: false,
    side: DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 1,
  })
  private resolver: AttachmentResolver | undefined
  private annotations: DrawnAnnotation[] = []
  private hoveredId: string | null = null
  private selectedIds = new Set<string>()
  // Lets clear() and newer updates discard an update still waiting for the font.
  private version = 0

  constructor(theme: ResolvedTheme) {
    this.group.name = 'mbd_annotations'
    this.palettes = {
      none: new AnnotationMaterials(annotationColor(theme)),
      hover: new AnnotationMaterials(new Color(SKETCH_HIGHLIGHT_COLOR)),
      selection: new AnnotationMaterials(new Color(SKETCH_SELECTION_COLOR)),
    }
  }

  addTo(parent: Object3D) {
    parent.add(this.group)
  }

  setVisible(visible: boolean) {
    this.group.visible = visible
  }

  // When a new GLB is accepted: build the face lookup from the B-rep.
  setGeometry(gltf: KITTYCAD_GLTF) {
    // Framing the replacement model can run before its annotation layout.
    // Retire the previous geometry's callouts and any pending font load.
    this.clear()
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
  // The orbit distance is the engine camera's eye offset: from its target to
  // the eye, in millimeters.
  updateView(camera: Camera, orbitDistanceMm: number) {
    const viewNormal = new Vector3()
    const sceneScale = engineSceneScale(orbitDistanceMm)
    for (const { object, anchor, normal, axisScale, layers } of this
      .annotations) {
      viewNormal.copy(normal).transformDirection(camera.matrixWorldInverse)
      object.visible = Math.abs(viewNormal.z) >= MIN_VIEW_NORMAL_Z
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
    // The scene may not update matrices itself
    // (LOCAL_WEBGPU_FREEZE_SCENE_MATRICES), and the picker copies them.
    this.group.updateMatrixWorld()
  }

  setTheme(theme: ResolvedTheme) {
    this.palettes.none.setColor(annotationColor(theme))
  }

  // The label rectangles of all annotations, with their annotation's ID.
  getPickTargets(): Mesh[] {
    return this.annotations.flatMap(({ pickTargets }) => pickTargets)
  }

  // Both return whether an annotation changed colour.
  setHovered(id: string | null) {
    this.hoveredId = id
    return this.applyHighlights()
  }

  setSelected(ids: Iterable<string>) {
    this.selectedIds = new Set(ids)
    return this.applyHighlights()
  }

  // In glTF world space.
  getBounds(): Box3 {
    return new Box3().setFromObject(this.group)
  }

  // Zoom to fit should ignore edge-on callouts hidden by updateView.
  getVisibleBounds(): Box3 {
    const bounds = new Box3()
    if (this.group.visible) {
      for (const { object } of this.annotations) {
        if (object.visible) bounds.expandByObject(object)
      }
    }
    return bounds
  }

  // The drawn bounds of the given annotations, in glTF world space.
  getSelectionBounds(ids: string[]): Box3 {
    const bounds = new Box3()
    for (const { id, object } of this.annotations) {
      if (ids.includes(id)) {
        bounds.union(new Box3().setFromObject(object))
      }
    }
    return bounds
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
    const placed = layoutAnnotation(
      id,
      definition,
      font.measure,
      artifacts,
      this.resolver
    )
    const anchor = placed && this.attachmentPoint(placed.attachment)
    if (placed && !anchor && this.resolver) {
      // TODO: Partial cylinders, other curved faces and other curves. The
      // engine places these from geometry the GLB doesn't describe.
      console.warn(
        `[MbdRenderer] Not drawing annotation ${id}: the local renderer only attaches annotations to planar faces, full cylinders, and line or circular edges.`
      )
    }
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
    for (const triangle of placed.layout.triangles ?? []) {
      getLayer(layers, triangle.depthBias).add(this.createTriangle(triangle))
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
    const pickTargets: Mesh[] = []
    object.traverse((child) => {
      if (child instanceof Mesh && child.material === this.labelBoxMaterial) {
        child.userData.annotationId = id
        pickTargets.push(child)
      }
    })
    this.group.add(object)
    const annotation: DrawnAnnotation = {
      id,
      object,
      pickTargets,
      highlight: 'none',
      anchor,
      normal,
      axisScale,
      layers: [...layers].map(([depthBias, layer]) => ({
        object: layer,
        depthBias,
      })),
    }
    this.annotations.push(annotation)
    this.applyHighlight(annotation)
  }

  private applyHighlights() {
    let changed = false
    for (const annotation of this.annotations) {
      changed = this.applyHighlight(annotation) || changed
    }
    return changed
  }

  private applyHighlight(annotation: DrawnAnnotation) {
    const highlight: Highlight = this.selectedIds.has(annotation.id)
      ? 'selection'
      : this.hoveredId === annotation.id
        ? 'hover'
        : 'none'
    if (highlight === annotation.highlight) {
      return false
    }
    annotation.highlight = highlight
    const materials = this.palettes[highlight]
    annotation.object.traverse((child) => {
      if (child instanceof LineSegments2) {
        child.material = materials.line(child.userData.widthPx)
      } else if (child instanceof Sprite) {
        child.material = materials.dot
      } else if (
        child instanceof Mesh &&
        child.material !== this.labelBoxMaterial
      ) {
        child.material = materials.text
      }
    })
    return true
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
      .flatMap((point, i) => [...withZ(points[i]), ...withZ(point)])
    const geometry = new LineSegmentsGeometry().setPositions(positions)
    const line = new LineSegments2(geometry, this.palettes.none.line(widthPx))
    line.userData.widthPx = widthPx
    line.renderOrder = RENDER_ORDER
    return line
  }

  private createDot({ position, sizePx }: MbdDot) {
    const sprite = new Sprite(this.palettes.none.dot)
    sprite.userData.sizePx = sizePx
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
    const glyphs = new Mesh(geometry, this.palettes.none.text)
    glyphs.renderOrder = RENDER_ORDER
    const object = new Group()
    object.add(glyphs)
    geometry.computeBoundingBox()
    const bounds = geometry.boundingBox
    if (bounds && !bounds.isEmpty()) {
      object.add(this.createLabelBox(bounds))
    }
    object.position.set(...withZ(label.position))
    object.scale.setScalar(label.pixelSize)
    return object
  }

  private createTriangle({ points }: MbdTriangle) {
    const geometry = new BufferGeometry()
    geometry.setAttribute(
      'position',
      new Float32BufferAttribute(points.flat(), 3)
    )
    const triangle = new Mesh(geometry, this.palettes.none.text)
    triangle.renderOrder = RENDER_ORDER
    return triangle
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

  private materials() {
    return [
      this.labelBoxMaterial,
      ...Object.values(this.palettes).flatMap((palette) => palette.all()),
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

// The materials annotations are drawn with in one colour. Shared by all
// annotations in that colour, so a highlight swaps materials instead of
// changing them.
class AnnotationMaterials {
  readonly text: MeshBasicNodeMaterial
  readonly dot: PointsNodeMaterial
  private readonly lines = new Map<number, Line2NodeMaterial>()

  constructor(private readonly color: Color) {
    this.text = new MeshBasicNodeMaterial({ color, side: DoubleSide })
    this.dot = createDotMaterial(color)
  }

  setColor(color: Color) {
    this.color.copy(color)
    for (const material of this.all()) {
      material.color.copy(color)
    }
  }

  line(widthPx: number) {
    let material = this.lines.get(widthPx)
    if (!material) {
      material = new Line2NodeMaterial({
        color: this.color,
        linewidth: widthPx,
      })
      material.worldUnits = false
      this.lines.set(widthPx, material)
    }
    return material
  }

  all() {
    return [this.text, this.dot, ...this.lines.values()]
  }
}

// Each sprite's size is a uniform of its own, so dots of every size share one
// material and shader.
function createDotMaterial(color: Color) {
  const material = new PointsNodeMaterial({ color, sizeAttenuation: false })
  material.sizeNode = uniform(0).onObjectUpdate(({ object }) =>
    Number(object?.userData.sizePx ?? 0)
  )
  // The sprite's own position places the dot.
  material.positionNode = vec3(0)
  // Round, like the engine's point sprites.
  material.opacityNode = step(uv().sub(0.5).length(), 0.5)
  material.alphaTest = 0.5
  return material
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
  id: string,
  definition: GdtAnnotationDefinition,
  measure: MeasureText,
  artifacts: ArtifactGraph,
  resolver: AttachmentResolver | undefined
): PlacedLayout | undefined {
  const { kind } = definition
  if (kind.type === 'dimension') {
    return layoutDistance(id, definition, kind, measure, resolver)
  }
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

// The engine prints the distance it measures between the two ends, so a
// distance is only drawn when both ends are found here, where the engine finds
// them.
function layoutDistance(
  id: string,
  definition: GdtAnnotationDefinition,
  dimension: GdtDimension,
  measure: MeasureText,
  resolver: AttachmentResolver | undefined
): PlacedLayout | undefined {
  if (!resolver) {
    return undefined
  }
  const { from, to } = dimension
  const fromPoint = resolver.resolve(from.target, from.position)
  const toPoint = resolver.resolve(to.target, to.position)
  if (!fromPoint || !toPoint) {
    // TODO: Partial cylinders, other curved faces, other curves, and edge
    // specifiers that pick among several edges. The engine measures these
    // from geometry or ordering the GLB doesn't describe.
    console.warn(
      `[MbdRenderer] Not drawing distance ${id}: the local renderer only measures between planar faces, full cylinders, and line or circular edges.`
    )
    return undefined
  }
  const layout = layoutDimension(
    definition,
    dimension,
    layoutPoint(toPoint, fromPoint, definition.plane),
    fromPoint.distanceTo(toPoint) / MM_TO_M,
    measure
  )
  return layout && { layout, attachment: from }
}

// A glTF point in a layout's coordinates around the given origin, in
// millimeters. Along the frame plane's axes it is divided by their lengths,
// because the renderer scales layouts by them.
function layoutPoint(
  point: Vector3,
  origin: Vector3,
  plane: ArtifactPlaneInfo
): Vec3 {
  const offset = point.clone().sub(origin).divideScalar(MM_TO_M)
  const xAxis = gltfVector(plane.xAxis)
  const yAxis = gltfVector(plane.yAxis)
  const normal = new Vector3().crossVectors(xAxis, yAxis).normalize()
  return [
    offset.dot(xAxis) / xAxis.lengthSq(),
    offset.dot(yAxis) / yAxis.lengthSq(),
    offset.dot(normal),
  ]
}

function withZ(point: [number, number] | Vec3): Vec3 {
  return [point[0], point[1], point[2] ?? 0]
}

// Camera::calculateDepthBias multiplies a bias by the scene scale, which
// Scene::updateSceneScale steps by decades of the camera's eye offset: 1 from
// 20 mm to 200 mm, 10 up to 2 m, 100 up to 20 m, and so on.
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

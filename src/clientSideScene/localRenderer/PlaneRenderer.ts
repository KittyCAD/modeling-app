import { MIN_CAMERA_SCENE_SCALE } from '@src/clientSideScene/cameraSceneScale'
import { createPlaneMaterials } from '@src/clientSideScene/localRenderer/planeMaterials'
import type { ArtifactGraph } from '@src/lang/wasm'
import { type ResolvedTheme, Themes } from '@src/lib/theme'
import type { PlaneVisibilityMap } from '@src/machines/modelingSharedTypes'
import {
  Box3,
  CanvasTexture,
  Color,
  DoubleSide,
  EdgesGeometry,
  Euler,
  Group,
  Matrix4,
  Mesh,
  type Object3D,
  PlaneGeometry,
  SRGBColorSpace,
  Vector3,
} from 'three'
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js'
import { LineSegments2 } from 'three/examples/jsm/lines/webgpu/LineSegments2.js'
import { type Line2NodeMaterial, MeshBasicNodeMaterial } from 'three/webgpu'

const PLANE_SIZE_MM = 100
const MILLIMETERS_TO_METERS = 1 / 1000
const LABEL_FONT = '24px "Source Code VF", monospace'
const LABEL_TEXTURE_SCALE = 2
const LABEL_MM_PER_PIXEL = 0.12
// Planes grow to at most this fraction of the camera-to-target distance. A 45°
// view is about 0.83 distances tall, so their edges stay (nearly) in view.
const MAX_PLANE_SIZE_PER_CAMERA_DISTANCE = 0.8
// Steps of about 3×. They stop at the camera's smallest clipping scale, since
// planes smaller than that get cut by the near clipping plane.
const PLANE_SCALES = [1000, 300, 100, 30, 10, 3, 1, 0.3, 0.1, 0.03, 0.01, 0.003]
// Planes crossing at their centers split each other into quadrants. Drawing
// each quadrant as its own mesh lets the renderer sort the translucent fills
// back to front, which it can't do for whole planes that intersect.
const QUADRANTS = [
  [-1, -1],
  [1, -1],
  [-1, 1],
  [1, 1],
] as const

// sRGB palette matching the engine; convert to linear when assigning materials.
const PLANES = [
  { key: 'xy', name: 'XY', label: 'Top', color: new Color(0.7, 0.28, 0.28) },
  { key: 'yz', name: 'YZ', label: 'Side', color: new Color(0.28, 0.7, 0.28) },
  { key: 'xz', name: 'XZ', label: 'Front', color: new Color(0.28, 0.28, 0.7) },
] as const

type PlaneLabel = {
  context: CanvasRenderingContext2D
  texture: CanvasTexture
  text: string
  background: Color
}

type Plane = {
  group: Group
  meshes: Mesh[]
  transform: Matrix4
  size: number
  defaultPlane?: (typeof PLANES)[number]
}

export class PlaneRenderer {
  readonly planes = new Map<string, Plane>()
  private readonly group = new Group()
  private readonly quadrantGeometry = new PlaneGeometry(
    PLANE_SIZE_MM / 2,
    PLANE_SIZE_MM / 2
  )
  private readonly borderGeometry = new LineSegmentsGeometry()
  private readonly materials: (MeshBasicNodeMaterial | Line2NodeMaterial)[] = []
  private readonly labels: PlaneLabel[] = []
  private readonly labelGeometries: PlaneGeometry[] = []
  // Offset plane materials with no appearance(color)
  private readonly offsetMaterials = createPlaneMaterials(
    new Color(0.6, 0.6, 0.6),
    0.3
  )
  // Offset planes colored with appearance(), rebuilt with the offset planes.
  private colorMaterials: ReturnType<typeof createPlaneMaterials>[] = []
  private scale = 1

  constructor(private theme: ResolvedTheme) {
    this.group.name = 'reference-planes'
    // Author in engine coordinates (Z-up, mm), then match glTF (Y-up, meters).
    this.group.rotation.x = -Math.PI / 2
    this.group.scale.setScalar(MILLIMETERS_TO_METERS)
    // The border goes around the whole plane, not each quadrant.
    const planeGeometry = new PlaneGeometry(PLANE_SIZE_MM, PLANE_SIZE_MM)
    const edges = new EdgesGeometry(planeGeometry)
    this.borderGeometry.fromEdgesGeometry(edges)
    edges.dispose()
    planeGeometry.dispose()
    this.materials.push(...Object.values(this.offsetMaterials))
  }

  updateDefaultPlanes(ids: Record<keyof PlaneVisibilityMap, string> | null) {
    if (!ids) return
    // A new engine session can change UUIDs without changing the plane visuals.
    for (const [id, plane] of this.planes) {
      if (!plane.defaultPlane || ids[plane.defaultPlane.key] === id) continue
      const newId = ids[plane.defaultPlane.key]
      this.planes.delete(id)
      for (const mesh of plane.meshes) {
        mesh.name = newId
      }
      this.planes.set(newId, plane)
    }
    for (const definition of PLANES) {
      const { key, name, label, color } = definition
      if (this.planes.has(ids[key])) continue
      const rotation = new Euler()
      if (key === 'yz') rotation.set(Math.PI / 2, Math.PI / 2, 0)
      if (key === 'xz') rotation.x = Math.PI / 2
      const materials = createPlaneMaterials(color, 0.1)
      this.materials.push(...Object.values(materials))
      const plane = this.addPlane(
        ids[key],
        new Matrix4().makeRotationFromEuler(rotation),
        PLANE_SIZE_MM,
        materials,
        definition
      )
      plane.group.name = name
      plane.group.add(
        this.createLabel(name, materials.borderMaterial.color, true)
      )
      plane.group.add(
        this.createLabel(label, materials.borderMaterial.color, false)
      )
      this.setTheme(this.theme)
    }
    this.applyScale()
  }

  updateOffsetPlanes(
    artifacts: ArtifactGraph,
    visibility?: Record<string, boolean>,
    defaultView?: Record<string, boolean>
  ) {
    for (const [id, plane] of this.planes) {
      if (plane.defaultPlane) continue
      plane.group.removeFromParent()
      this.planes.delete(id)
    }
    this.disposeColorMaterials()
    for (const artifact of artifacts.values()) {
      if (
        artifact.type !== 'plane' ||
        visibility?.[artifact.id] === true ||
        // Only a plane hidden explicitly by KCL may override its hidden flag.
        (artifact.hidden &&
          !(
            defaultView?.[artifact.id] && visibility?.[artifact.id] === false
          )) ||
        !artifact.planeInfo ||
        artifact.size == null
      )
        continue
      const { origin, xAxis, yAxis, zAxis } = artifact.planeInfo
      const transform = new Matrix4()
        .makeBasis(
          new Vector3(xAxis.x, xAxis.y, xAxis.z),
          new Vector3(yAxis.x, yAxis.y, yAxis.z),
          new Vector3(zAxis.x, zAxis.y, zAxis.z)
        )
        .setPosition(origin.x, origin.y, origin.z)
      let materials = this.offsetMaterials
      if (artifact.color) {
        const { r, g, b, a } = artifact.color
        materials = createPlaneMaterials(new Color(r, g, b), a)
        this.colorMaterials.push(materials)
      }
      this.addPlane(artifact.id, transform, artifact.size, materials)
    }
    this.applyScale()
  }

  private disposeColorMaterials() {
    for (const { fillMaterial, borderMaterial } of this.colorMaterials) {
      fillMaterial.dispose()
      borderMaterial.dispose()
    }
    this.colorMaterials = []
  }

  private addPlane(
    id: string,
    transform: Matrix4,
    size: number,
    materials: ReturnType<typeof createPlaneMaterials>,
    defaultPlane?: Plane['defaultPlane']
  ) {
    const group = new Group()
    group.name = id
    group.matrixAutoUpdate = false
    const meshes = QUADRANTS.map(([x, y]) => {
      const mesh = new Mesh(this.quadrantGeometry, materials.fillMaterial)
      // Picking returns these meshes; their name is the engine entity UUID for either kind of plane.
      mesh.name = id
      mesh.position.set((x * PLANE_SIZE_MM) / 4, (y * PLANE_SIZE_MM) / 4, 0)
      return mesh
    })
    const border = new LineSegments2(
      this.borderGeometry,
      materials.borderMaterial
    )
    border.name = `${defaultPlane?.name ?? id}-border`
    group.add(...meshes, border)
    const plane = { group, meshes, transform, size, defaultPlane }
    this.planes.set(id, plane)
    this.group.add(group)
    return plane
  }

  addTo(parent: Object3D) {
    parent.add(this.group)
  }

  /** The scene doesn't update matrices in each frame, and planes scale with zoom. */
  updateMatrixWorld() {
    this.group.updateMatrixWorld()
  }

  setDefaultVisibility(visibility: PlaneVisibilityMap) {
    for (const { defaultPlane, group } of this.planes.values()) {
      if (defaultPlane) group.visible = visibility[defaultPlane.key]
    }
  }

  /** Actual visible geometry in glTF meters, including zoom scaling and labels. */
  getDrawnBounds() {
    const bounds = new Box3()
    this.group.updateWorldMatrix(true, true)
    this.group.traverseVisible((object) => {
      if (object instanceof Mesh) bounds.union(new Box3().setFromObject(object))
    })
    return bounds
  }

  /**
   * The visible planes' bounds as the engine's Plane::getBoundingBox gives
   * them: centered on the origin, spanning the plane's size along its X and Y
   * axes added together. That ignores the scale they are drawn at.
   */
  getVisibleBounds() {
    const bounds = new Box3()
    const xAxis = new Vector3()
    const yAxis = new Vector3()
    const zAxis = new Vector3()
    for (const { group, transform, size } of this.planes.values()) {
      if (group.visible) {
        transform.extractBasis(xAxis, yAxis, zAxis)
        const halfDimensions = xAxis.add(yAxis).multiplyScalar(size / 2)
        const origin = new Vector3().setFromMatrixPosition(transform)
        bounds.union(
          new Box3(
            origin.clone().sub(halfDimensions),
            origin.add(halfDimensions)
          )
        )
      }
    }
    return bounds
  }

  updateScale(cameraDistanceMm: number, fixedGridScale?: number) {
    this.scale = fixedGridScale ?? getPlaneScale(cameraDistanceMm)
    this.applyScale()
  }

  private applyScale() {
    const scale = new Vector3()
    for (const { group, transform, size } of this.planes.values()) {
      // Scale dimensions and labels, never the plane's world-space origin.
      group.matrix
        .copy(transform)
        .scale(scale.setScalar((this.scale * size) / PLANE_SIZE_MM))
      group.matrixWorldNeedsUpdate = true
    }
  }

  setTheme(theme: ResolvedTheme) {
    this.theme = theme
    for (const { context, texture, text, background: labelBackground } of this
      .labels) {
      const width = context.canvas.width / LABEL_TEXTURE_SCALE
      const height = context.canvas.height / LABEL_TEXTURE_SCALE
      context.fillStyle = labelBackground.getStyle()
      context.fillRect(0, 0, width, height)
      context.fillStyle = theme === Themes.Light ? '#000000' : '#ffffff'
      context.fillText(text, width / 2, height / 2)
      texture.needsUpdate = true
    }
  }

  dispose() {
    this.planes.clear()
    this.group.removeFromParent()
    this.group.clear()
    this.quadrantGeometry.dispose()
    this.borderGeometry.dispose()
    this.labelGeometries.forEach((geometry) => geometry.dispose())
    this.materials.forEach((material) => material.dispose())
    this.disposeColorMaterials()
    this.labels.forEach(({ texture }) => texture.dispose())
  }

  private createLabel(text: string, background: Color, topLeft: boolean) {
    const canvas = document.createElement('canvas')
    const context = canvas.getContext('2d')
    if (!context) {
      console.warn('Unable to draw default plane label: 2D canvas unavailable')
      return new Group()
    }
    context.font = LABEL_FONT
    const width = Math.ceil(context.measureText(text).width) + 20
    const height = 32
    canvas.width = width * LABEL_TEXTURE_SCALE
    canvas.height = height * LABEL_TEXTURE_SCALE
    context.scale(LABEL_TEXTURE_SCALE, LABEL_TEXTURE_SCALE)
    context.font = LABEL_FONT
    context.textAlign = 'center'
    context.textBaseline = 'middle'
    const texture = new CanvasTexture(canvas)
    texture.colorSpace = SRGBColorSpace
    this.labels.push({ context, texture, text, background })

    const material = new MeshBasicNodeMaterial({
      map: texture,
      side: DoubleSide,
      toneMapped: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    })
    this.materials.push(material)
    const labelWidth = width * LABEL_MM_PER_PIXEL
    const labelHeight = height * LABEL_MM_PER_PIXEL
    const geometry = new PlaneGeometry(labelWidth, labelHeight)
    this.labelGeometries.push(geometry)
    const label = new Mesh(geometry, material)
    label.name = text
    const corner = topLeft ? -1 : 1
    label.position.set(
      (corner * (PLANE_SIZE_MM - labelWidth)) / 2,
      (-corner * (PLANE_SIZE_MM - labelHeight)) / 2,
      0
    )
    return label
  }
}

// The largest listed scale that keeps planes within their maximum size.
function getPlaneScale(cameraDistanceMm: number) {
  const maxScale =
    (cameraDistanceMm * MAX_PLANE_SIZE_PER_CAMERA_DISTANCE) / PLANE_SIZE_MM
  return (
    PLANE_SCALES.find((scale) => scale <= maxScale) ?? MIN_CAMERA_SCENE_SCALE
  )
}

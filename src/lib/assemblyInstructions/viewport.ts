import type { ReadonlySignal } from '@preact/signals-core'
import type { LocalRendererPreferences } from '@src/lib/kcl/scene/presentationPreferences'
import { cadToGltf } from '@src/lib/assemblyInstructions/model'
import {
  Box3,
  Color,
  DecrementWrapStencilOp,
  DoubleSide,
  FrontSide,
  BackSide,
  Group,
  IncrementWrapStencilOp,
  type Material,
  MathUtils,
  Mesh,
  MeshBasicMaterial,
  NotEqualStencilFunc,
  OrthographicCamera,
  Plane,
  PlaneGeometry,
  Vector3,
  ZeroStencilOp,
} from 'three'
import { ClippingGroup } from 'three/webgpu'
import {
  LocalRenderer,
  type LocalRendererFailure,
} from '@src/clientSideScene/localRenderer/LocalRenderer'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import type {
  Composition,
  Placement,
} from '@src/lib/assemblyInstructions/guide'
import type { Assembly, Part } from '@src/lib/assemblyInstructions/model'

export function createInstructionViewport(
  host: HTMLDivElement,
  assembly: Assembly,
  spec: Composition,
  preferences: ReadonlySignal<LocalRendererPreferences>,
  onRendererFailed: (failure: LocalRendererFailure) => void
) {
  const model = new Group()
  model.matrixAutoUpdate = false
  model.matrix.copy(cadToGltf)
  const camera = new OrthographicCamera()
  camera.up.set(0, 1, 0)
  const controls = new OrbitControls(camera, host)
  controls.enableZoom = false
  const normal = new Vector3(...(spec.section?.normal ?? [0, 1, 0])).normalize()
  const cadPlane = new Plane(normal, -(spec.section?.offset ?? 0))
  const plane = new Plane()
  const drawnEdges: NonNullable<Part['edges']>[] = []
  const ownedMaterials = new Set<Material>()
  const bounds = new Box3()
  const motion: { pivot: Group; item: Placement; center: Vector3 }[] = []
  const caps: Mesh<PlaneGeometry, MeshBasicMaterial>[] = []
  const clipped: ClippingGroup[] = []
  const stencils: Mesh[] = []
  const capQuatAxis = new Vector3(0, 0, 1)
  for (const [index, item] of spec.parts.entries()) {
    const part = assembly.parts.get(item.part)!
    const center = new Vector3(...part.center)
    const pivot = new Group()
    const body = part.model.clone(true)
    body.position.copy(center).negate()
    pivot.add(body)
    pivot.position.copy(center)
    model.add(pivot)
    motion.push({ pivot, item, center })
    const half = new Vector3(...part.size).multiplyScalar(0.5)
    const home = new Box3(center.clone().sub(half), center.clone().add(half))
    bounds.union(home)
    if (item.from || item.turn) {
      const start = center.clone().add(new Vector3(...(item.from ?? [0, 0, 0])))
      const extent = item.turn ? new Vector3().setScalar(half.length()) : half
      if (item.turn) {
        // A rotated corner can reach past the installed box anywhere along the path.
        bounds.expandByPoint(center.clone().sub(extent))
        bounds.expandByPoint(center.clone().add(extent))
      }
      bounds.union(
        new Box3(start.clone().sub(extent), start.clone().add(extent))
      )
    }
    // Keep line geometry out of the stencil shells, which count only face triangles.
    const edge = part.edges?.clone(false)
    if (edge) {
      drawnEdges.push(edge)
    }
    if (
      !spec.section ||
      (spec.section.parts && !spec.section.parts.includes(item.part))
    ) {
      if (edge) body.add(edge)
      continue
    }
    const cut = new ClippingGroup()
    cut.clippingPlanes = [plane]
    pivot.add(cut)
    cut.add(body)
    clipped.push(cut)
    const stencilMats = [
      [BackSide, IncrementWrapStencilOp],
      [FrontSide, DecrementWrapStencilOp],
    ] as const
    for (const [side, op] of stencilMats) {
      const mat = new MeshBasicMaterial({
        side,
        depthWrite: false,
        depthTest: false,
        colorWrite: false,
        stencilWrite: true,
        stencilFail: op,
        stencilZFail: op,
        stencilZPass: op,
      })
      ownedMaterials.add(mat)
      const shell = body.clone(true)
      shell.traverse((o) => {
        if (o instanceof Mesh) {
          o.material = mat
          o.renderOrder = index * 3 + 1
          stencils.push(o)
        }
      })
      cut.add(shell)
    }
    if (edge) body.add(edge)
    const mat = new MeshBasicMaterial({
      color: new Color('#c9864b'),
      side: DoubleSide,
      stencilWrite: true,
      stencilFunc: NotEqualStencilFunc,
      // Clear this body's winding count even where another body hides the cap.
      stencilFail: ZeroStencilOp,
      stencilZFail: ZeroStencilOp,
      stencilZPass: ZeroStencilOp,
    })
    ownedMaterials.add(mat)
    const cap = new Mesh(new PlaneGeometry(1, 1), mat)
    cap.quaternion.setFromUnitVectors(capQuatAxis, normal)
    cap.renderOrder = index * 3 + 2
    caps.push(cap)
    model.add(cap)
  }
  const center = bounds.getCenter(new Vector3())
  const radius = Math.max(bounds.getSize(new Vector3()).length() / 2, 0.001)
  const direction = new Vector3(...(spec.camera ?? [1.45, -2, 1])).normalize()
  camera.position
    .copy(center)
    .addScaledVector(direction, radius * 4)
    .applyMatrix4(cadToGltf)
  const radiusMeters = radius / 1000
  camera.near = radiusMeters * 0.01
  camera.far = radiusMeters * 12
  controls.target.copy(center).applyMatrix4(cadToGltf)
  controls.update()
  controls.saveState()
  const renderer = LocalRenderer.forComposition(
    host,
    {
      model,
      camera,
      bounds: bounds.clone().applyMatrix4(cadToGltf),
      stencil: caps.length > 0,
    },
    onRendererFailed
  )
  const draw = renderer.redraw
  const unsubscribe = preferences.subscribe(
    ({ enableSSAO, backfaceColor, highlightEdges }) => {
      renderer.setEnableSSAO(enableSSAO)
      assembly.setBackfaceColor(backfaceColor)
      for (const edge of drawnEdges) edge.visible = highlightEdges
      draw()
    }
  )
  function resize() {
    const w = Math.max(1, host.clientWidth),
      h = Math.max(1, host.clientHeight),
      aspect = w / h
    const height = (radiusMeters * 1.04) / Math.min(1, aspect)
    camera.top = height
    camera.bottom = -height
    camera.left = -height * aspect
    camera.right = height * aspect
    camera.updateProjectionMatrix()
    draw()
  }
  function update(progress: number, sectionOn: boolean, offset: number) {
    for (const { pivot, item, center } of motion) {
      const t = 1 - progress
      pivot.position
        .copy(center)
        .addScaledVector(new Vector3(...(item.from ?? [0, 0, 0])), t)
      const [x, y, z] = item.turn ?? [0, 0, 0]
      pivot.rotation.set(
        MathUtils.degToRad(x * t),
        MathUtils.degToRad(y * t),
        MathUtils.degToRad(z * t)
      )
    }
    cadPlane.constant = -offset
    plane.copy(cadPlane).applyMatrix4(cadToGltf)
    for (const group of clipped) group.enabled = sectionOn
    for (const shell of stencils) shell.visible = sectionOn
    for (const cap of caps) {
      cap.visible = sectionOn
      cadPlane.projectPoint(center, cap.position)
      cap.scale.setScalar(radius * 3)
    }
    draw()
  }
  controls.addEventListener('change', draw)
  const observer = new ResizeObserver(resize)
  observer.observe(host)
  update(1, true, spec.section?.offset ?? 0)
  resize()
  return {
    update,
    radius,
    reset: () => controls.reset(),
    dispose() {
      unsubscribe()
      observer.disconnect()
      controls.dispose()
      for (const cap of caps) cap.geometry.dispose()
      for (const material of ownedMaterials) material.dispose()
      renderer.dispose()
    },
  }
}

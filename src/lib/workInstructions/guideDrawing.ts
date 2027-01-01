import type { SolidMesh, SolidModel } from '@src/lib/kcl/scene/solidMeshes'
import { assemblyScene } from '@src/lib/workInstructions/assemblyScene'
import {
  direction,
  placed,
  type Step,
} from '@src/lib/workInstructions/sequence'
import { ArrowHelper, Box3, OrthographicCamera, Vector3 } from 'three'

const width = 960
const height = 570
const split = 600
const bounds = (p: SolidMesh) =>
  new Box3(new Vector3(...p.min), new Vector3(...p.max))

// Look towards the entry face, with enough obliquity to show the insertion arrow.
// Fit projected bounds for each visible body. Parts in later steps must not shrink the drawing.
export function guideFrame(
  active: SolidMesh,
  prior: SolidMesh[],
  step: Step,
  aspect: number
) {
  const incoming = new Vector3(...direction(step.from))
  const eye = new Vector3(0.78, -0.86, 0.64)
  eye.setComponent(
    'XYZ'.indexOf(step.from[1]),
    step.from[0] === '+' ? 1.25 : -1.25
  )
  const boxes = [...prior, active].map(bounds)
  const extent = new Box3()
  for (const box of boxes) {
    extent.union(box)
  }
  const span = Math.max(0.001, extent.getSize(new Vector3()).length())
  const target = extent.getCenter(new Vector3())
  const camera = new OrthographicCamera(-1, 1, 1, -1, span * 0.01, span * 8)
  camera.up.set(0, 0, 1)
  camera.position.copy(target).addScaledVector(eye.normalize(), span * 3)
  camera.lookAt(target)
  camera.updateMatrixWorld()
  const projected = new Box3()
  for (const box of boxes) {
    projected.union(box.applyMatrix4(camera.matrixWorldInverse))
  }
  let arrow: { start: Vector3; length: number; direction: Vector3 } | undefined
  if (prior.length && step.kind === 'place' && step.travel !== 0) {
    const part = bounds(active)
    const edge = Math.abs(part.getSize(new Vector3()).dot(incoming)) / 2
    const start = part
      .getCenter(new Vector3())
      .addScaledVector(incoming, edge + span * 0.22)
    const length = span * 0.2
    arrow = { start, length, direction: incoming.negate() }
    projected.expandByPoint(
      start.clone().applyMatrix4(camera.matrixWorldInverse)
    )
  }
  const center = projected.getCenter(new Vector3())
  const size = projected.getSize(new Vector3())
  const half = Math.max(span * 0.001, size.x / aspect, size.y) * 0.56
  camera.left = center.x - half * aspect
  camera.right = center.x + half * aspect
  camera.top = center.y + half
  camera.bottom = center.y - half
  camera.updateProjectionMatrix()
  return { camera, arrow }
}

export function guideDrawing(model: SolidModel) {
  const canvas = document.createElement('canvas')
  const { scene, renderer, bodies, key, dispose } = assemblyScene(canvas, model)
  key.position.set(3, -6, 7)
  renderer.shadowMap.enabled = false
  renderer.autoClear = false
  renderer.setSize(width, height, false)
  const pointer = new ArrowHelper(
    new Vector3(0, 0, -1),
    new Vector3(),
    1,
    0x0066c7
  )
  scene.add(pointer)
  function draw(steps: Step[], index: number, active: SolidMesh) {
    const step = steps[index]
    const installed = placed(steps, index)
    const prior = model.parts.filter(
      (p) => p.key !== active.key && installed.has(p.key)
    )
    const panel = prior.length ? split : width
    renderer.setScissorTest(false)
    renderer.setClearColor(0xffffff)
    renderer.clear()
    renderer.setScissorTest(true)
    function view(left: number, w: number, context: SolidMesh[]) {
      const { camera, arrow } = guideFrame(active, context, step, w / height)
      renderer.setViewport(left, 0, w, height)
      renderer.setScissor(left, 0, w, height)
      renderer.setClearColor(left ? 0xe3edf9 : 0xeff4fa)
      renderer.clear()
      pointer.visible = false
      if (context.length) {
        for (const { mesh, material, part, edges } of bodies) {
          mesh.visible = part.key !== active.key && installed.has(part.key)
          material.color.setHex(0xc2cfde)
          edges.material.opacity = 0.38
        }
        renderer.render(scene, camera)
        // Overlay the selected part in its true position even when the housing hides it.
        renderer.clearDepth()
      }
      for (const { mesh, material, part, edges } of bodies) {
        mesh.visible = part.key === active.key
        if (mesh.visible) {
          material.color.setHex(0x1485e6)
          edges.material.opacity = 0.7
        }
      }
      if (arrow) {
        pointer.visible = true
        pointer.position.copy(arrow.start)
        pointer.setDirection(arrow.direction)
        pointer.setLength(
          arrow.length,
          arrow.length * 0.28,
          arrow.length * 0.15
        )
      }
      renderer.render(scene, camera)
    }
    view(0, panel, prior)
    if (prior.length) {
      view(split + 2, width - split - 2, [])
    }
    return { image: canvas.toDataURL('image/png'), detail: prior.length > 0 }
  }
  return {
    draw,
    dispose() {
      pointer.dispose()
      dispose()
    },
  }
}

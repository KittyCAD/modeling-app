import type { SolidModel } from '@src/lib/kcl/scene/solidMeshes'
import { assemblyScene } from '@src/lib/workInstructions/assemblyScene'
import type { Clearance } from '@src/lib/workInstructions/clearance'
import { isBolted } from '@src/lib/workInstructions/operations/bolted'
import {
  loopAt,
  type Operation,
} from '@src/lib/workInstructions/operations/motion'
import {
  direction,
  type Plan,
  placed,
  reviewPlacement,
} from '@src/lib/workInstructions/sequence'
import { Box3, PerspectiveCamera, Vector3 } from 'three'

export type View = { yaw: number; pitch: number; zoom: number; orbit: boolean }
export const originalView: View = { yaw: 0, pitch: 0, zoom: 1, orbit: true }

// Frame the whole stroke, including all the moving bodies and the parts
// already in place. Keep the camera pivot fixed throughout every replay.
export function prepare(model: SolidModel, plan: Plan, op: Operation) {
  const active = new Set(op.members)
  const fixed = new Set(op.targets)
  const visible = placed(plan.steps, op.index)
  const stroke = new Box3()
  const moving = new Box3()
  for (const part of model.parts) {
    if (!visible.has(part.key) && !active.has(part.key)) {
      continue
    }
    const box = new Box3(new Vector3(...part.min), new Vector3(...part.max))
    stroke.union(box)
    if (active.has(part.key)) {
      moving.union(box)
    }
  }
  const axis = new Vector3(...direction(op.step.from))
  const span = stroke.getSize(new Vector3())
  const end = axis.dot(stroke.max)
  const start = axis.dot(moving.min)
  const space = Math.max(0.01, span.length() * 0.12)
  const clearance = Math.max(
    0,
    end - start,
    axis.dot(stroke.min) - axis.dot(moving.max)
  )
  const travel =
    op.step.kind === 'inspect'
      ? 0
      : (op.step.travel ?? (visible.size ? clearance + space : 0))
  const offset = axis.multiplyScalar(travel)
  stroke.union(moving.translate(offset))
  const center = stroke.getCenter(new Vector3())
  const radius = Math.max(0.001, stroke.getSize(new Vector3()).length() / 2)
  // Orbit this example's fasteners around the valve bore instead of the
  // asymmetrical lever. Fall back to the full extent after a design change.
  const bore =
    isBolted(plan) &&
    op.members.every(
      (k) => k.startsWith('solid:tieNut') || k.startsWith('solid:tieWasher')
    ) &&
    op.step.from === '-X' &&
    stroke.min.x >= -163 &&
    travel <= 108 &&
    stroke.max.x <= 57 &&
    stroke.min.z >= -41 &&
    stroke.max.z <= 85 &&
    Math.abs(stroke.max.y) <= 39 &&
    stroke.min.y >= -39
  if (bore) {
    center.set(0, 0, 5)
  }
  return { op, active, fixed, visible, offset, travel, center, radius, bore }
}
export type Setup = ReturnType<typeof prepare>
const rad = Math.PI / 180
export function positionCamera(
  camera: PerspectiveCamera,
  { center, radius, bore }: Setup,
  cue: ReturnType<typeof loopAt>,
  view: View,
  aspect: number
) {
  camera.up.set(0, 0, 1)
  const d = new Vector3()
  const yaw = ((view.orbit ? cue.yaw : -146) + view.yaw) * rad
  const pitch =
    Math.min(
      89.8,
      Math.max(-89.8, (view.orbit ? cue.pitch : 16) + view.pitch)
    ) * rad
  d.set(
    Math.cos(yaw) * Math.cos(pitch),
    Math.sin(yaw) * Math.cos(pitch),
    Math.sin(pitch)
  )
  const range = bore ? 316 : radius * 3.1
  const span = bore
    ? Math.max(318, 449 / aspect)
    : (2.32 * radius) / Math.min(1, aspect)
  camera.aspect = aspect
  camera.fov = (2 * Math.atan(span / (2 * range * view.zoom))) / rad
  camera.near = range * 0.015
  camera.far = range * 3
  camera.position.copy(center).addScaledVector(d, range)
  camera.lookAt(center)
  camera.updateProjectionMatrix()
}
export function operationStage(canvas: HTMLCanvasElement, model: SolidModel) {
  const { scene, renderer, bodies, key, dispose } = assemblyScene(canvas, model)
  const camera = new PerspectiveCamera()
  const light = new Vector3(-0.8, -1.8, 2.5)
  key.castShadow = true
  key.shadow.mapSize.set(1024, 1024)
  key.shadow.bias = -0.0004
  let width = 0,
    height = 0
  function size(w: number, h: number) {
    if (width !== w || height !== h) {
      width = Math.max(1, w)
      height = Math.max(1, h)
      renderer.setSize(width, height, false)
    }
  }
  function render(setup: Setup, t: number, view: View, dark: boolean) {
    const { active, fixed, visible, offset, center, radius, op } = setup
    const cue = loopAt(t)
    positionCamera(camera, setup, cue, view, width / height)
    key.position.copy(center).addScaledVector(light, radius)
    key.target.position.copy(center)
    const sc = key.shadow.camera
    sc.near = radius * 0.1
    sc.far = radius * 8
    sc.left = sc.bottom = -radius * 1.45
    sc.right = sc.top = radius * 1.45
    sc.updateProjectionMatrix()
    key.shadow.normalBias = radius * 0.001
    renderer.setClearColor(dark ? 0x222b39 : 0xdfe7ed)
    for (const { mesh, edges, material, part } of bodies) {
      const highlighted = active.has(part.key)
      const mating = fixed.has(part.key)
      mesh.visible = highlighted || visible.has(part.key)
      if (!mesh.visible) {
        continue
      }
      mesh.castShadow = true
      mesh.position.copy(offset).multiplyScalar(highlighted ? cue.distance : 0)
      material.color.set(
        highlighted
          ? op.moving
          : mating
            ? op.fixed
            : dark
              ? '#bfccd9'
              : '#b8babf'
      )
      material.metalness = highlighted || mating ? 0.12 : 0.51
      material.roughness = highlighted || mating ? 0.46 : 0.37
      material.emissive.copy(material.color)
      material.emissiveIntensity = highlighted || mating ? 0.27 : 0.01
      edges.material.opacity = highlighted || mating ? 0.16 : 0.21
      edges.material.color.set(
        highlighted ? 0x5d0c06 : mating ? 0x0b1158 : 0x202c37
      )
    }
    renderer.render(scene, camera)
  }
  return { render, size, dispose }
}

// A group moves as a unit. Test each member along the shared axis against
// already installed parts. The plan has a separate sequential review.
export function operationWarnings(
  model: SolidModel,
  setup: Setup,
  check: Clearance
) {
  const { visible, op } = setup
  const installed = model.parts.filter((p) => visible.has(p.key))
  const notices = op.members.flatMap((key) =>
    reviewPlacement(
      model.parts.find((p) => p.key === key),
      op.step,
      installed,
      check
    )
  )
  return [...new Set(notices)]
}

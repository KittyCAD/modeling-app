import type {
  Point3,
  SolidMesh,
  SolidModel,
} from '@src/lib/kcl/scene/solidMeshes'
import {
  direction,
  type Plan,
  type Step,
} from '@src/lib/workInstructions/sequence'
import { Vector3 } from 'three'

export const motions = ['Explode', 'Draw', 'Assemble'] as const
export type Motion = (typeof motions)[number]
export const views = ['Isometric', 'Front', 'Top', 'Right'] as const
export type View = (typeof views)[number]
export type Options = {
  style: 'Blueprint' | 'Shaded'
  motion: Motion
  view: View
  spread: number
  labels: boolean
  yaw: number
  pitch: number
}
export const defaults: Options = {
  style: 'Blueprint',
  motion: 'Explode',
  view: 'Isometric',
  spread: 1,
  labels: true,
  yaw: -36,
  pitch: 27,
}

export type Item = {
  number: number
  part: SolidMesh
  step: Step
  move: Vector3
  travel: number
}
export function motionItems(model: SolidModel, plan: Plan): Item[] {
  const min = [Infinity, Infinity, Infinity],
    max = [-Infinity, -Infinity, -Infinity]
  for (const p of model.parts) {
    for (let i = 0; i < 3; i++) {
      min[i] = Math.min(min[i], p.min[i])
      max[i] = Math.max(max[i], p.max[i])
    }
  }
  const extent = Math.max(...max.map((v, i) => v - min[i]))
  const travelByAxis = new Map<string, number>()
  const parts = new Map(model.parts.map((p) => [p.key, p]))
  const placements = plan.steps.filter((s) => s.kind === 'place')
  return placements.flatMap((step, i) => {
    const part = parts.get(step.part)
    if (!part) {
      return []
    }
    const axis = direction(step.from)
    const k = axis.findIndex((n) => n !== 0)
    const thickness = part.max[k] - part.min[k]
    const gap = Math.max(0.1, extent * 0.14)
    const outer = axis[k] > 0 ? max[k] - part.min[k] : part.max[k] - min[k]
    const automatic =
      i === 0
        ? 0
        : Math.max(
            outer + gap,
            (travelByAxis.get(step.from) ?? 0) + gap + thickness
          )
    const travel = step.travel ?? automatic
    travelByAxis.set(step.from, travel)
    return [
      {
        number: i + 1,
        part,
        step,
        move: new Vector3(...axis).multiplyScalar(travel),
        travel,
      },
    ]
  })
}

export function ease(t: number) {
  const c = Math.min(1, Math.max(0, t))
  return c * c * c * (c * (c * 6 - 15) + 10)
}
export function phase(motion: Motion, t: number, count: number) {
  const leg =
    motion === 'Draw'
      ? 1
      : ease((t - 0.035) / 0.315) * (1 - ease((t - 0.65) / 0.315))
  const order = count * Math.max(0, (t - 0.14) / 0.74)
  const move = (i: number) => {
    if (motion !== 'Assemble') {
      return leg
    }
    if (t < 0.09) {
      return ease(t / 0.09)
    }
    return 1 - ease(order - i)
  }
  const labels =
    motion === 'Draw'
      ? Math.min(1, Math.max(0, (t - 0.253) / 0.275))
      : motion === 'Assemble'
        ? ease(t / 0.06) * (1 - ease((t - 0.12) / 0.06))
        : ease((t - 0.3) / 0.115) * (1 - ease((t - 0.585) / 0.115))
  const draw =
    motion === 'Draw' ? Math.min(1, Math.max(0, (t - 0.035) / 0.29)) : 1
  return { move, labels, draw }
}
export function cameraDirection(options: Options): Point3 {
  const { view, yaw, pitch } = options
  if (view === 'Front') {
    return [0, -1, 0]
  }
  if (view === 'Top') {
    return [0, -0.00001, 1]
  }
  if (view === 'Right') {
    return [1, 0, 0]
  }
  const a = (yaw * Math.PI) / 180,
    b = (pitch * Math.PI) / 180
  return [Math.sin(a) * Math.cos(b), -Math.cos(a) * Math.cos(b), Math.sin(b)]
}

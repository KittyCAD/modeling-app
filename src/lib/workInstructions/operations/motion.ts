import { isArray, isRecord } from '@src/lib/utils'
import type { Plan, Step } from '@src/lib/workInstructions/sequence'

export const defaultColors = { moving: '#ff431b', fixed: '#3041ff' }
export type MotionGroup = {
  members: string[]
  targets: string[]
  moving: string
  fixed: string
}
export type Operation = MotionGroup & { index: number; step: Step }

function names(value: unknown): value is string[] {
  return (
    isArray(value) &&
    value.length <= 128 &&
    value.every((x) => typeof x === 'string' && x.length <= 2000) &&
    new Set(value).size === value.length
  )
}
export function parseGroup(value: unknown): MotionGroup | undefined {
  if (!isRecord(value)) {
    return
  }
  const { members, targets, moving, fixed } = value
  const color = (c: unknown): c is string =>
    typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c)
  if (
    names(members) &&
    members.length &&
    names(targets) &&
    color(moving) &&
    color(fixed)
  ) {
    return { members, targets, moving, fixed }
  }
}

export function operations(steps: Step[]): Operation[] {
  const groups: Operation[] = []
  const prior = new Set<string>()
  for (let index = 0; index < steps.length; ) {
    const step = steps[index]
    const group = step.motion
    const keep =
      group &&
      group.members.length > 0 &&
      step.kind === 'place' &&
      group.targets.every((x) => prior.has(x)) &&
      group.members.every((key, n) => {
        const s = steps[index + n]
        return s?.part === key && s.kind === 'place' && (n === 0 || !s.motion)
      })
    // Reordering, new geometry and inspection steps must never animate the wrong fasteners.
    const clip = keep
      ? group
      : { members: [step.part], targets: [], ...defaultColors }
    groups.push({ ...clip, index, step })
    if (step.kind === 'place') {
      for (const name of clip.members) {
        prior.add(name)
      }
    }
    index += clip.members.length
  }
  return groups
}

export function validGroups(steps: Step[]) {
  return operations(steps).every(
    (op) => !op.step.motion || op.members === op.step.motion.members
  )
}

// Drop a broken link without losing the underlying placement or inspection.
export function repairGroups(plan: Plan): Plan {
  const invalid = operations(plan.steps).filter(
    (op) => op.step.motion && op.members !== op.step.motion.members
  )
  if (!invalid.length) {
    return plan
  }
  const steps = plan.steps.slice()
  for (const { index } of invalid) {
    steps[index] = { ...steps[index] }
    delete steps[index].motion
  }
  return { ...plan, steps }
}

export function groupSizeLimit(plan: Plan, op: Operation) {
  if (op.step.kind !== 'place') {
    return 1
  }
  let size = 1
  while (size < 128) {
    const s = plan.steps[op.index + size]
    if (!s || s.kind !== 'place' || s.motion) {
      break
    }
    size++
  }
  return size
}
export function groupEdit(
  plan: Plan,
  op: Operation,
  change: Partial<Pick<MotionGroup, 'moving' | 'fixed' | 'targets'>> & {
    size?: number
  }
): Plan {
  if (op.step.kind !== 'place') {
    return plan
  }
  const size = change.size ?? op.members.length
  if (!Number.isInteger(size) || size < 1 || size > groupSizeLimit(plan, op)) {
    return plan
  }
  const members = plan.steps.slice(op.index, op.index + size).map((s) => s.part)
  const motion = parseGroup({
    members,
    targets: change.targets ?? op.targets,
    moving: change.moving ?? op.moving,
    fixed: change.fixed ?? op.fixed,
  })
  if (!motion) {
    return plan
  }
  const steps = plan.steps.slice()
  steps[op.index] = { ...op.step, motion }
  return validGroups(steps) ? { ...plan, steps } : plan
}

export const duration = 7.2
export const frames = 90
// Angle, elevation and travel are independent. Pause at the seated position so
// the joint can be inspected from each side before replaying the insertion.
const keys = [
  [0, -146, 16],
  [16, -146, 16],
  [20, -136, 19],
  [25, -118, 16],
  [30, -78, 13],
  [35, -47, 19],
  [37, -30, 24],
  [40, 0, 33],
  [43, 27, 28],
  [46, 47, 28],
  [49, 61, 26],
  [52, 72, 19],
  [55, 83, 12],
  [59, 97, 9],
  [64, 119, 9],
  [69, 138, 14],
  [71, 145, 22],
  [73, 157, 23],
  [75, 175, 23],
  [77, 181, 23],
  [78, 189, 20],
  [80, 198, 18],
  [85, 212, 17],
  [89, 218, 16],
  [90, 218, 16],
]
function interpolate(frame: number, col: number) {
  let i = 1
  while (i < keys.length - 1 && frame > keys[i][0]) {
    i++
  }
  const a = keys[i - 1],
    b = keys[i]
  const t = Math.max(0, Math.min(1, (frame - a[0]) / (b[0] - a[0])))
  return a[col] + (b[col] - a[col]) * t
}
export function loopAt(seconds: number) {
  const f = Math.max(
    0,
    Math.min(frames - 1, seconds * (frames / duration) + 1e-9)
  )
  const start = f >= 71 ? 71 : f >= 46 ? 46 : f >= 20 ? 20 : -5
  const u = Math.max(0, Math.min(1, (f - start) / 13))
  return {
    yaw: interpolate(f, 1),
    pitch: interpolate(f, 2),
    distance: 1 - u,
    pass: start === -5 ? 1 : start === 20 ? 2 : start === 46 ? 3 : 4,
  }
}

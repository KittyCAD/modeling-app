import type { Point3, SolidModel } from '@src/lib/kcl/scene/solidMeshes'
import { ease, type Item, motionItems } from '@src/lib/workInstructions/motion'
import type { Plan } from '@src/lib/workInstructions/sequence'
import { Box3, Vector3 } from 'three'

export type SceneMode = 'Model' | 'Steps' | 'Cycle'
export type Camera = {
  yaw: number
  pitch: number
  scale: number
  center: Point3
}
export type Cue = {
  mode: SceneMode
  step: number
  selected: string[]
  ghost: boolean
  isolate: boolean
  path: boolean
  section: boolean
  focus: boolean
  explode: number
  progress: number
  angle: number
}
export type PartPlacement = {
  offset: Vector3
  rotation: number
  opacity: number
  emphasis: 'selected' | 'inserting' | 'normal'
}
type Chapter = {
  start: number
  duration: number
  title: string
  step: number
  kind: 'overview' | 'separate' | 'step' | 'cycle' | 'finish'
}
const hardware = new Set(['handle', 'stem', 'lockNut', 'ball'])
export const initial: Cue = {
  mode: 'Model',
  step: 0,
  selected: [],
  ghost: false,
  isolate: false,
  path: false,
  section: false,
  focus: false,
  explode: 0,
  progress: 1,
  angle: 0,
}

// These waypoints apply only to the dimensions and world axes of the supplied
// example. Other designs always use their own exported geometry and work plan.
function matchesValve(parts: Item[]) {
  const sizes: Record<string, number[]> = {
    housing: [-30, -32, -32, 30, 32, 32],
    ball: [-21.12, -24.8, -24.8, 21.12, 24.8, 24.8],
    handle: [-11, -11, 47, 91, 11, 52],
    stem: [-5, -5, 24.9, 5, 5, 58],
    lockNut: [-9, -7.794, 52, 9, 7.794, 58],
    inletFlange: [-65, -43, -43, -32, 43, 43],
    outletFlange: [32, -43, -43, 65, 43, 43],
    inletSeat: [-30, -24.8, -24.8, -21, 24.8, 24.8],
    outletSeat: [21, -24.8, -24.8, 30, 24.8, 24.8],
    inletGasket: [-32, -30, -30, -30, 30, 30],
    outletGasket: [30, -30, -30, 32, 30, 30],
    packingGland: [-13, -13, 32, 13, 13, 47],
  }
  return (
    parts.length === 12 &&
    new Set(parts.map(({ part }) => part.label)).size === 12 &&
    parts.every(({ part: p }) => {
      const values = [...p.min, ...p.max]
      return (
        Object.hasOwn(sizes, p.label) &&
        sizes[p.label].every((v, k) => Math.abs(values[k] - v) < 0.35)
      )
    })
  )
}

export function story(model: SolidModel, plan: Plan) {
  const parts = motionItems(model, plan)
  const index = new Map(parts.map((item, i) => [item.part.key, i]))
  const steps = plan.steps.map((step) => ({
    step,
    item: parts[index.get(step.part) ?? 0],
  }))
  const assembled = new Box3()
  const separated = new Box3()
  for (const { part, move } of parts) {
    const bounds = new Box3(new Vector3(...part.min), new Vector3(...part.max))
    assembled.union(bounds)
    separated.union(bounds.translate(move))
  }
  separated.union(assembled)
  const valve = matchesValve(parts)
  const span = assembled.getSize(new Vector3())
  const size = Math.max(0.001, span.x, span.y, span.z)
  const chapters: Chapter[] = []
  let duration = 0
  function add(
    kind: Chapter['kind'],
    title: string,
    seconds: number,
    step = -1
  ) {
    chapters.push({ start: duration, duration: seconds, title, step, kind })
    duration += seconds
  }
  add('overview', 'Assembly overview', 3)
  add('separate', 'Exploded view', 5)
  const timing: Record<string, number> = {
    housing: 2,
    outletSeat: 3,
    outletGasket: 2,
    outletFlange: 3,
    ball: 6,
    inletSeat: 3,
    inletGasket: 2,
    inletFlange: 3,
    stem: 4,
    packingGland: 4,
    handle: 3,
    lockNut: 3,
  }
  for (const [i, { step, item }] of steps.entries()) {
    const seconds =
      step.kind === 'inspect'
        ? 3
        : valve
          ? timing[item.part.label]
          : Math.max(1, Math.min(4, 60 / steps.length))
    add('step', step.title, seconds, i)
  }
  if (valve) {
    add('cycle', 'Quarter turn', 8)
  }
  add('finish', 'Assembled view', 4)
  return { parts, steps, assembled, separated, size, chapters, duration, valve }
}
export type Story = ReturnType<typeof story>
export function stepCue(s: Story, step: number, progress = 0): Cue {
  const { item } = s.steps[step]
  return {
    ...initial,
    mode: 'Steps',
    step,
    selected: [item.part.key],
    progress,
    section: s.valve && ['ball', 'inletSeat', 'stem'].includes(item.part.label),
  }
}

export function at(s: Story, seconds: number) {
  const t = Math.min(s.duration, Math.max(0, seconds))
  const chapter =
    s.chapters.find((c) => t < c.start + c.duration) ??
    s.chapters[s.chapters.length - 1]
  const u = (t - chapter.start) / chapter.duration
  let cue = { ...initial }
  let orbit = 0
  switch (chapter.kind) {
    case 'overview':
      orbit = -25 + 38 * ease(u)
      break
    case 'separate':
      cue.explode = ease(u * 1.6)
      orbit = 13 - 26 * ease(u)
      break
    case 'step': {
      const position = ease((u - 0.12) / 0.68)
      cue = stepCue(s, chapter.step, position)
      orbit = -6 + 12 * ease(u)
      break
    }
    case 'cycle':
      cue = {
        ...initial,
        mode: 'Cycle',
        step: s.steps.length - 1,
        angle: 90 * (ease((u - 0.09) / 0.26) - ease((u - 0.61) / 0.26)),
        section: true,
      }
      orbit = -38 + 47 * ease(u)
      break
    case 'finish':
      cue.step = s.steps.length - 1
      orbit = 12 - 28 * ease(u)
      break
  }
  return { cue, chapter, orbit }
}
export function place(s: Story, cue: Cue, item: Item): PartPlacement {
  const { mode, step, selected, isolate } = cue
  const part = item.part
  const active = s.steps[step]
  const inserting =
    mode === 'Steps' && active.item === item && active.step.kind === 'place'
  const isSelected = selected.includes(part.key)
  const later =
    mode === 'Steps' &&
    !inserting &&
    s.steps.findIndex(
      (entry) => entry.item === item && entry.step.kind === 'place'
    ) > step
  let opacity = 1
  if (isolate && !isSelected) {
    opacity = 0
  } else if (later) {
    opacity = cue.ghost ? 0.08 : 0
  } else if (cue.ghost && !isSelected) {
    opacity = 0.12
  } else if (cue.section && s.valve && !inserting) {
    if (part.label === 'housing') {
      opacity = 0.105
    }
    if (part.label.endsWith('Flange')) {
      opacity = 0.22
    }
    if (part.label.endsWith('Gasket')) {
      opacity = 0.38
    }
  }
  const rotation =
    mode === 'Cycle' && s.valve && hardware.has(part.label)
      ? (-cue.angle * Math.PI) / 180
      : 0
  const offset = item.move
    .clone()
    .multiplyScalar(inserting ? 1 - cue.progress : cue.explode)
  return {
    rotation,
    offset,
    opacity,
    emphasis: inserting ? 'inserting' : isSelected ? 'selected' : 'normal',
  }
}

function frameBounds(b: Box3): Camera {
  const span = b.getSize(new Vector3())
  return {
    center: b.getCenter(new Vector3()).toArray(),
    scale: Math.max(
      0.001,
      span.z * 1.27,
      span.y * 1.18,
      span.x * 0.93,
      span.length() * 0.79
    ),
    yaw: -36,
    pitch: 24,
  }
}
function bounds(item: Item) {
  return new Box3(new Vector3(...item.part.min), new Vector3(...item.part.max))
}
export function cameraAt(
  s: Story,
  cue: Cue,
  aspect: number,
  orbit = 0
): Camera {
  let camera = frameBounds(s.assembled)
  if (cue.mode === 'Steps') {
    const { step, item } = s.steps[cue.step]
    const base = bounds(item)
    const prior = s.steps
      .slice(0, cue.step)
      .filter((e) => e.step.kind === 'place')
    for (const entry of prior) {
      base.union(bounds(entry.item))
    }
    const moved = bounds(item).translate(
      item.move
        .clone()
        .multiplyScalar(step.kind === 'place' ? 1 - cue.progress : 0)
    )
    camera = frameBounds(base.union(moved))
    if (s.valve) {
      const n = item.part.label
      const vertical = ['stem', 'packingGland', 'handle', 'lockNut'].includes(n)
      const side = n.startsWith('outlet') ? 1 : -1
      camera.yaw = vertical ? -29 : side * 34
      camera.pitch = vertical ? 27 : 20
      if (vertical) {
        const center =
          item.part.min[2] + (item.part.max[2] - item.part.min[2]) / 2
        const z =
          center +
          (step.kind === 'place' ? item.travel * (1 - cue.progress) : 0)
        const range = n === 'handle' ? 110 : n === 'stem' ? 107 : 78
        camera.center = [n === 'handle' ? 24 : 0, 0, Math.max(27, (z + 38) / 2)]
        camera.scale = Math.max(range, Math.abs(z - 37) + 55)
      } else if (n === 'ball' || n.endsWith('Seat')) {
        const x =
          (item.part.max[0] + item.part.min[0]) / 2 +
          (step.kind === 'place' ? item.move.x * (1 - cue.progress) : 0)
        camera.center = [x * 0.58, 0, 0]
        camera.scale = Math.max(104, Math.abs(x) * 0.92 + 67)
      }
    }
  } else if (cue.mode === 'Cycle') {
    camera = { yaw: -14, pitch: 18, center: [0, 0, 7], scale: 153 }
  } else if (cue.explode > 0) {
    const b = s.assembled.clone()
    for (const item of s.parts) {
      b.union(
        bounds(item).translate(item.move.clone().multiplyScalar(cue.explode))
      )
    }
    camera = frameBounds(b)
    if (s.valve) {
      camera.scale *= 1 - 0.105 * cue.explode
    }
  }
  camera.yaw += orbit
  if (cue.focus && cue.selected.length) {
    const b = new Box3()
    for (const item of s.parts) {
      if (!cue.selected.includes(item.part.key)) {
        continue
      }
      const p = place(s, cue, item)
      b.union(bounds(item).translate(p.offset))
      if (cue.path) {
        b.union(bounds(item)).union(bounds(item).translate(item.move))
      }
    }
    if (!b.isEmpty()) {
      const detail = frameBounds(b)
      camera.center = detail.center
      camera.scale = Math.max(detail.scale * 1.35, s.size * 0.17)
    }
  }
  // In a docked view the width, rather than the height, often constrains
  // the shot. Keep the entire line of separated components in frame.
  const widthFactor =
    s.valve && cue.mode === 'Model' && !cue.focus
      ? 1.34 + 0.28 * cue.explode
      : 1.62
  camera.scale *= Math.max(1, widthFactor / Math.max(aspect, 0.1))
  return camera
}

import type {
  Point3,
  SolidMesh,
  SolidModel,
} from '@src/lib/kcl/scene/solidMeshes'
import { isArray, isRecord } from '@src/lib/utils'
import {
  type Clearance,
  clearanceChecks,
} from '@src/lib/workInstructions/clearance'
import {
  type MotionGroup,
  parseGroup,
  repairGroups,
  validGroups,
} from '@src/lib/workInstructions/operations/motion'
export const approaches = ['+Z', '-Z', '+X', '-X', '+Y', '-Y'] as const
export type Approach = (typeof approaches)[number]
export type Step = {
  part: string
  kind: 'place' | 'inspect'
  title: string
  instruction: string
  tool: string
  check: string
  seconds: number
  from: Approach
  travel?: number
  motion?: MotionGroup
}
export type Plan = {
  format: 'zoo-work-instructions/1'
  title: string
  revision: string
  parts: Record<string, string>
  steps: Step[]
}
export const readable = (label: string) =>
  label
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .trim()
export const dimension = (part: SolidMesh) =>
  part.max.map((v, k) => Number((v - part.min[k]).toFixed(2))).join(' × ') +
  ' mm'
export function direction(axis: Approach): Point3 {
  const xyz: Point3 = [0, 0, 0]
  xyz['XYZ'.indexOf(axis[1])] = axis[0] === '+' ? 1 : -1
  return xyz
}

export function placed(steps: Step[], index: number) {
  return new Set(
    steps
      .slice(0, index)
      .filter((s) => s.kind === 'place')
      .map((s) => s.part)
  )
}

// Use swept bounding boxes first. Only run projected triangle checks on candidates.
export function obstacles(
  part: SolidMesh,
  others: SolidMesh[],
  axis: Approach,
  check: Clearance = clearanceChecks()
) {
  const d = direction(axis)
  return others
    .filter(
      (other) =>
        other !== part &&
        other.max.every((end, i) => {
          const margin = 0.001
          return (
            (d[i] < 0 || end > part.min[i] + margin) &&
            (d[i] > 0 || other.min[i] < part.max[i] - margin)
          )
        })
    )
    .flatMap((other) => {
      const index = d.findIndex((value) => value !== 0)
      const result = check(part, other, index, d[index])
      return result === 'clear' ? [] : [{ other, result }]
    })
}

function measure(part: SolidMesh) {
  return (part.max[0] - part.min[0]) * (part.max[1] - part.min[1])
}
function place(part: SolidMesh, prior: SolidMesh[], check: Clearance): Step {
  const name = readable(part.label)
  const from =
    approaches.find((axis) => !obstacles(part, prior, axis, check).length) ??
    '+Z'
  const anchor = prior
    .filter(
      (p) =>
        p.max[2] <= part.min[2] + 0.01 &&
        [0, 1].every((i) => p.max[i] > part.min[i] && p.min[i] < part.max[i])
    )
    .sort((a, b) => b.max[2] - a.max[2])[0]
  return {
    kind: 'place',
    part: part.key,
    title: (prior.length ? 'Position ' : 'Set ') + name,
    instruction: prior.length
      ? 'Align ' +
        name +
        (anchor ? ` with ${readable(anchor.label)}` : ' with the assembly') +
        '. Move it into the highlighted position.'
      : `Identify ${name}. Orient it as shown and support it on a stable fixture.`,
    tool: '',
    seconds: 0,
    from,
    check: prior.length
      ? 'Verify location and orientation against the model.'
      : 'Confirm the reference faces are oriented as shown.',
  }
}

export function inspection(part: SolidMesh): Step {
  return {
    kind: 'inspect',
    part: part.key,
    title: `Inspect ${readable(part.label)}`,
    instruction: 'Review the highlighted part against the drawing.',
    tool: '',
    check: '',
    seconds: 0,
    from: '+Z',
  }
}

export function fingerprint(part: SolidMesh) {
  // A tessellation change triggers review even when the envelope is unchanged.
  const values = new Uint32Array(
    part.positions.buffer,
    part.positions.byteOffset,
    part.positions.length
  )
  let tag = 2166136261
  for (const n of values) {
    tag = Math.imul(tag ^ n, 16777619)
  }
  return `${values.length}-${(tag >>> 0).toString(16)}`
}

export function draft(
  model: SolidModel,
  previous?: Plan,
  check = clearanceChecks()
) {
  const parts = Object.fromEntries(
    model.parts.map((p) => [p.key, fingerprint(p)])
  )
  const ordered = [...model.parts].sort(
    (a, b) => a.min[2] - b.min[2] || measure(b) - measure(a)
  )
  const steps =
    previous?.steps.filter((s) => Object.hasOwn(parts, s.part)) ?? []
  const present = placed(steps, steps.length)
  const prior = ordered.filter((p) => present.has(p.key))
  for (const p of ordered) {
    if (present.has(p.key)) {
      continue
    }
    steps.push(place(p, prior, check))
    prior.push(p)
  }
  const changed = previous
    ? ordered
        .filter((p) => previous.parts[p.key] !== parts[p.key])
        .map((p) => p.label)
    : []
  const removed = previous
    ? Object.keys(previous.parts).filter((key) => !Object.hasOwn(parts, key))
    : []
  const plan: Plan = {
    format: 'zoo-work-instructions/1',
    title: previous?.title || readable(model.file.replace(/\.kcl$/i, '')),
    revision: previous?.revision ?? 'A',
    parts,
    steps,
  }
  return { plan: repairGroups(plan), changed, removed }
}

export function reviewPlacement(
  part: SolidMesh | undefined,
  step: Step,
  installed: SolidMesh[],
  check: Clearance
) {
  const notes: string[] = []
  if (!part) {
    notes.push('Missing part.')
  } else if (step.kind === 'place') {
    // Older drafts copied dimensions into editable prose. Leave author text
    // intact, but flag a conflicting size in the editor, operation and guide.
    const size = step.instruction.match(
      /\((\d+(?:\.\d+)? × \d+(?:\.\d+)? × \d+(?:\.\d+)? mm)\)/
    )?.[1]
    if (
      size &&
      step.instruction.startsWith(
        `Identify ${readable(part.label)} (${size})`
      ) &&
      size !== dimension(part)
    ) {
      notes.push(
        `Review the instruction for ${part.label}. It lists ${size}, but the model measures ${dimension(part)}.`
      )
    }
    const hits = obstacles(part, installed, step.from, check)
    const overlaps = hits
      .filter((h) => h.result === 'overlap')
      .map((h) => h.other.label)
    const possible = hits
      .filter((h) => h.result === 'unknown')
      .map((h) => h.other.label)
    if (overlaps.length) {
      notes.push(
        'The straight approach crosses ' +
          overlaps.join(', ') +
          '. Check mating geometry, order or direction.'
      )
    }
    if (possible.length) {
      notes.push(
        'Bounding boxes overlap ' +
          possible.join(', ') +
          '. Detailed check unavailable. Verify clearance.'
      )
    }
  } else if (!installed.includes(part)) {
    notes.push('Inspection precedes placement.')
  }
  if (!step.instruction.trim() || !step.title.trim()) {
    notes.push('Add the missing instruction or title.')
  }
  if (!step.check.trim()) {
    notes.push('Define an acceptance check.')
  }
  return notes
}

export function review(
  plan: Plan,
  model: SolidModel,
  check = clearanceChecks()
) {
  const installed: SolidMesh[] = []
  const warnings: string[][] = []
  for (const step of plan.steps) {
    const part = model.parts.find((p) => p.key === step.part)
    warnings.push(reviewPlacement(part, step, installed, check))
    if (part && step.kind === 'place') {
      installed.push(part)
    }
  }
  return warnings
}

export function readPlan(text: string, model: SolidModel): Plan | Error {
  if (text.length > 2_000_000) {
    return new Error('This work plan is too large.')
  }
  const invalid = new Error('Select a Zoo work plan saved for this assembly.')
  try {
    const obj = JSON.parse(text)
    const valid = (s: unknown, n = 2000): s is string =>
      typeof s === 'string' && s.length <= n
    if (
      obj?.format !== 'zoo-work-instructions/1' ||
      !valid(obj.title, 160) ||
      !valid(obj.revision, 40) ||
      !obj.parts ||
      !isArray(obj.steps) ||
      obj.steps.length < 1 ||
      obj.steps.length > 256
    ) {
      return invalid
    }
    const data: Step[] = [],
      seen = new Set<string>()
    for (const entry of obj.steps) {
      if (!isRecord(entry)) {
        return invalid
      }
      const s = entry as Partial<Step>
      const motion = parseGroup(s.motion)
      if (s.motion !== undefined && !motion) {
        return invalid
      }
      if (
        !s.kind ||
        !s.from ||
        typeof s.seconds !== 'number' ||
        !valid(s.part) ||
        !valid(obj.parts[s.part], 100) ||
        !model.parts.some((p) => p.key === s.part) ||
        !['place', 'inspect'].includes(s.kind) ||
        !valid(s.title, 160) ||
        !valid(s.instruction) ||
        !valid(s.tool, 160) ||
        !valid(s.check) ||
        !Number.isInteger(s.seconds) ||
        s.seconds < 0 ||
        s.seconds > 86400 ||
        (s.travel !== undefined &&
          (typeof s.travel !== 'number' ||
            !Number.isFinite(s.travel) ||
            s.travel < 0 ||
            s.travel > 1000000)) ||
        !approaches.includes(s.from)
      ) {
        return invalid
      }
      if (s.kind === 'place') {
        if (seen.has(s.part)) {
          return invalid
        }
        seen.add(s.part)
      }
      const { kind, part, title, instruction, tool, check, seconds, from } = s
      data.push({
        kind,
        part,
        title,
        instruction,
        tool,
        check,
        seconds,
        from,
        ...(motion ? { motion } : {}),
        ...(s.travel === undefined ? {} : { travel: s.travel }),
      })
    }
    if (seen.size !== model.parts.length || !validGroups(data)) {
      return invalid
    }
    return {
      format: 'zoo-work-instructions/1',
      title: obj.title,
      revision: obj.revision,
      steps: data,
      parts: Object.fromEntries(
        model.parts.map((p) => [p.key, obj.parts[p.key]])
      ),
    }
  } catch {
    return invalid
  }
}

export function duration(seconds: number) {
  if (!seconds) {
    return 'Unestimated'
  }
  return [
    seconds >= 60 ? `${Math.floor(seconds / 60)} min` : '',
    seconds % 60 ? `${seconds % 60} s` : '',
  ]
    .filter(Boolean)
    .join(' ')
}

export function fileBase(name: string) {
  return (
    name
      .replace(/[^\p{L}\p{N}_ -]+/gu, '_')
      .trim()
      .slice(0, 90) || 'Assembly'
  )
}
export function savePlan(plan: Plan) {
  download(
    `${fileBase(plan.title)}-${fileBase(plan.revision)}.work.json`,
    new Blob([JSON.stringify(plan, null, 2)], { type: 'application/json' })
  )
}
export function download(filename: string, blob: Blob) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 30000)
}

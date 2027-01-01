import { clearanceChecks } from '@src/lib/workInstructions/clearance'
import { guideFixture } from '@src/lib/workInstructions/fixture'
import {
  boltedFixture,
  boltedKcl,
  boltedPlan,
  isBolted,
} from '@src/lib/workInstructions/operations/bolted'
import {
  duration,
  frames,
  groupEdit,
  groupSizeLimit,
  loopAt,
  operations,
  parseGroup,
  repairGroups,
  validGroups,
} from '@src/lib/workInstructions/operations/motion'
import {
  operationWarnings,
  originalView,
  positionCamera,
  prepare,
} from '@src/lib/workInstructions/operations/scene'
import {
  draft,
  inspection,
  type Plan,
  readPlan,
  review,
} from '@src/lib/workInstructions/sequence'
import { PerspectiveCamera, Vector3 } from 'three'
import { describe, expect, it } from 'vitest'

const valve = boltedFixture()
const recipe = boltedPlan(draft(valve).plan)
const steps = operations(recipe.steps)
const final = steps[13]
const sample = (n: number) => loopAt((n * duration) / frames)
const parse = (p: Plan) => readPlan(JSON.stringify(p), valve)

describe('bolted valve operation', () => {
  it('locates all 23 solids in the editable source, using the final 12 for three groups', () => {
    const kcl = boltedKcl()
    expect(isBolted(recipe)).toBe(true)
    expect(valve.parts.length).toBe(23)
    for (const p of valve.parts) {
      expect(kcl).toContain(`${p.label} = `)
    }
    expect(steps).toHaveLength(14)
    expect(steps.flatMap((s) => s.members)).toEqual(
      recipe.steps.map((s) => s.part)
    )
    expect(steps.slice(-3).map((s) => s.members.length)).toEqual([4, 4, 4])
    expect(final.targets).toEqual(steps[11].members)
    expect(final.members).toEqual(
      ['A', 'B', 'C', 'D'].map((n) => `solid:tieNut${n}`)
    )
    expect(parse(recipe)).toEqual(recipe)
  })
  it('moves four hollow nuts from the inlet along matching bolt axes to the washers', () => {
    const stage = prepare(valve, recipe, final)
    expect(stage.visible.size).toBe(19)
    expect(stage.bore).toBe(true)
    expect(stage.offset.x).toEqual(-108)
    expect(stage.offset.y).toEqual(0)
    expect(stage.offset.z).toEqual(0)
    const part = (key: string) => valve.parts.find((p) => p.key === key)
    final.members.forEach((key, n) => {
      const nut = part(key),
        bolt = part(final.targets[n]),
        washer = part(steps[12].members[n])
      if (!nut || !bolt || !washer) {
        throw new Error('Missing fastener')
      }
      for (const k of [1, 2]) {
        expect(nut.min[k] + nut.max[k]).toBeCloseTo(bolt.min[k] + bolt.max[k])
        expect(nut.min[k] + nut.max[k]).toBeCloseTo(
          washer.min[k] + washer.max[k]
        )
      }
      expect(nut.max[0]).toEqual(washer.min[0])
      expect(nut.min[0]).toBeGreaterThan(bolt.min[0])
      expect(nut.max[0] + stage.offset.x).toBeLessThan(bolt.min[0])
    })
    expect(review(recipe, valve).slice(-4).flat()).toEqual([])
  })
  it('keeps the 90-frame loop in time at both export rates', () => {
    expect(frames / duration).toBe(12.5)
    expect(sample(0).distance).toBeGreaterThan(0.5)
    expect(sample(0).yaw).toBeCloseTo(sample(16).yaw)
    for (const f of [8, 19, 33, 45, 59, 70, 84, 89]) {
      expect(sample(f).distance).toBe(0)
    }
    for (const f of [20, 46, 71]) {
      expect(sample(f - 0.5).distance).toBe(0)
      expect(sample(f).distance).toBeCloseTo(1)
      expect(sample(f + 0.5).distance).toBeLessThan(1)
      for (let i = 1; i <= 13; i++) {
        expect(sample(f + i).distance).toBeLessThan(sample(f + i - 1).distance)
      }
    }
    expect(sample(40).yaw).toBeCloseTo(0)
    expect(sample(89).yaw - sample(0).yaw).toBeGreaterThan(357)
  })
  it('keeps the whole stroke in frame from a docked pane through a widescreen export', () => {
    const camera = new PerspectiveCamera()
    const p = new Vector3()
    // Every corner of every part bounds the projected mesh. Test the two
    // limiting aspect ratios at both the GIF and MP4 sample times.
    for (const op of [steps[11], steps[12], final]) {
      const setup = prepare(valve, recipe, op)
      let limit = 0
      for (const aspect of [0.72, 848 / 476]) {
        for (let i = 0; i < frames * 2; i++) {
          const cue = sample(i / 2)
          positionCamera(camera, setup, cue, originalView, aspect)
          camera.updateMatrixWorld()
          for (const part of valve.parts) {
            const moving = setup.active.has(part.key)
            if (!moving && !setup.visible.has(part.key)) {
              continue
            }
            for (const x of [part.min[0], part.max[0]]) {
              for (const y of [part.min[1], part.max[1]]) {
                for (const z of [part.min[2], part.max[2]]) {
                  p.set(x, y, z)
                  if (moving) {
                    p.addScaledVector(setup.offset, cue.distance)
                  }
                  p.project(camera)
                  limit = Math.max(
                    limit,
                    Math.abs(p.x),
                    Math.abs(p.y),
                    Math.abs(p.z)
                  )
                }
              }
            }
          }
        }
      }
      expect(limit).toBeLessThan(1)
    }
    expect(
      prepare(valve, recipe, { ...final, step: { ...final.step, travel: 250 } })
        .bore
    ).toBe(false)
  })
  it('preserves edits, rejects invalid target colors and refuses to assign later parts', () => {
    const plan = groupEdit(recipe, final, {
      moving: '#781c63',
      fixed: '#bc2d00',
      targets: final.targets.slice(1),
    })
    expect(operations(plan.steps)[13].targets).toHaveLength(3)
    expect(parse(plan)).toEqual(plan)
    expect(groupEdit(recipe, final, { targets: [final.step.part] })).toBe(
      recipe
    )
    for (const change of [
      { members: [] },
      { targets: [final.members[1]] },
      { members: [final.members[2]] },
      { moving: 'url(invalid)' },
      { fixed: 'red' },
      { members: Array(129).fill('repeated') },
      { targets: ['X', 'X'] },
    ]) {
      const copy = structuredClone(recipe)
      Object.assign(copy.steps[final.index].motion ?? {}, change)
      expect(parse(copy)).toBeInstanceOf(Error)
    }
    expect(parseGroup(null)).toBeUndefined()
  })
  it('tests moving parts against the installed set on the shared axis and still warns about real obstructions', () => {
    const setup = prepare(valve, recipe, final)
    expect(operationWarnings(valve, setup, clearanceChecks())).toEqual([])
    expect(
      operationWarnings(valve, setup, () => 'unknown').length
    ).toBeGreaterThan(0)
    const wrong = prepare(valve, recipe, {
      ...final,
      step: { ...final.step, from: '+X' },
    })
    expect(
      operationWarnings(valve, wrong, clearanceChecks()).join(' ')
    ).toContain('inletFlange')
  })
  it('splits and rejoins a group, leaving the prior washer motion untouched', () => {
    const plan = groupEdit(recipe, final, { size: 2 })
    const cut = operations(plan.steps)
    expect(cut).toHaveLength(16)
    expect(groupSizeLimit(plan, cut[12])).toBe(4)
    expect(groupEdit(plan, cut[12], { size: 5 })).toBe(plan)
    expect(groupEdit(plan, cut[13], { size: 4 })).toEqual(recipe)
  })
  it('repairs invalidated plans after an inspection, geometry removal or reorder without hiding a placement', () => {
    const reorder = structuredClone(recipe)
    const last = reorder.steps.pop()
    if (!last) {
      throw new Error('No nut')
    }
    reorder.steps.unshift(last)
    expect(validGroups(reorder.steps)).toBe(false)
    expect(repairGroups(reorder).steps).toHaveLength(23)
    expect(operations(repairGroups(reorder).steps)).toHaveLength(17)
    const changed = draft(
      {
        ...valve,
        parts: valve.parts.filter((p) => p.key !== final.targets[0]),
      },
      recipe
    )
    expect(validGroups(changed.plan.steps)).toBe(true)
    expect(operations(changed.plan.steps)).toHaveLength(22)
    const inspected = structuredClone(recipe)
    inspected.steps.splice(final.index + 1, 0, inspection(valve.parts[0]))
    const fixed = repairGroups(inspected)
    expect(
      operations(fixed.steps).filter((op) => op.step.kind === 'inspect')
    ).toHaveLength(1)
    expect(parse(fixed)).toEqual(fixed)
  })
  it('groups other projects, honors a fixed part and resists edits across inspections', () => {
    const model = guideFixture()
    const { plan } = draft(model)
    expect(boltedPlan(plan)).toBe(plan)
    plan.steps.splice(3, 0, inspection(model.parts[0]))
    const ops = operations(plan.steps)
    expect(groupSizeLimit(plan, ops[1])).toBe(2)
    expect(groupEdit(plan, ops[3], { size: 2 })).toBe(plan)
    const next = groupEdit(plan, ops[1], {
      size: 2,
      targets: [ops[0].step.part],
    })
    const grouped = operations(next.steps)[1]
    const layout = prepare(model, next, grouped)
    expect(layout.visible.size).toBe(1)
    expect(layout.active.size).toBe(2)
    expect(layout.travel).toBeGreaterThan(0)
    expect(layout.bore).toBe(false)
    expect(prepare(model, plan, ops[3]).travel).toBe(0)
    expect(readPlan(JSON.stringify(next), model)).toEqual(next)
  })
})

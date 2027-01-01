import type { SolidMesh } from '@src/lib/kcl/scene/solidMeshes'
import { clearanceChecks } from '@src/lib/workInstructions/clearance'
import { guideFixture } from '@src/lib/workInstructions/fixture'
import { escapeText } from '@src/lib/workInstructions/guide'
import {
  draft,
  duration,
  inspection,
  obstacles,
  placed,
  readPlan,
  review,
} from '@src/lib/workInstructions/sequence'
import { describe, expect, it } from 'vitest'

describe('assembly planner', () => {
  it('orders the foundation first and each component exactly once', () => {
    const model = guideFixture()
    model.parts.reverse()
    const { plan } = draft(model)
    expect(plan.steps.map((s) => s.part).slice(0, 2)).toEqual([
      'example:Base plate',
      'example:Guide flange',
    ])
    expect(placed(plan.steps, 999).size).toBe(model.parts.length)
    expect(
      plan.steps.every((s) => s.kind === 'place' && s.check.length > 0)
    ).toBe(true)
    expect(duration(122)).toBe('2 min 2 s')
    expect(duration(0)).toBe('Unestimated')
  })
  it('checks the approach direction, rejects a blocked path, and allows contact', () => {
    const {
      parts: [plate, mount],
    } = guideFixture()
    const check = clearanceChecks()
    expect(obstacles(mount, [plate], '+Z', check)).toHaveLength(0)
    expect(obstacles(mount, [plate], '-Z', check)[0].result).toBe('overlap')
    expect(obstacles(plate, [mount], '+Z', check)[0].result).toBe('overlap')
    expect(obstacles(plate, [mount], '-Z', check)).toHaveLength(0)
  })
  it('permits a straight approach through a real bore and detects an off-center fit', () => {
    const {
      parts: [plate],
    } = guideFixture()
    const pin = (x: number): SolidMesh => ({
      label: 'Pin',
      key: 'pin',
      min: [x - 2, -2, 0],
      max: [x + 2, 2, 8],
      positions: new Float32Array([
        x - 2,
        -2,
        0,
        x + 2,
        -2,
        0,
        x,
        2,
        0,
        x - 2,
        -2,
        8,
        x,
        2,
        8,
        x + 2,
        -2,
        8,
      ]),
    })
    expect(obstacles(pin(0), [plate], '+Z')).toHaveLength(0)
    expect(obstacles(pin(14), [plate], '+Z')[0].result).toBe('overlap')
    expect(
      obstacles(
        { ...pin(14), positions: new Float32Array(200_000) },
        [plate],
        '+Z'
      )[0].result
    ).toBe('unknown')
  })
  it('flags inspection before installation and missing acceptance checks', () => {
    const model = guideFixture()
    const { plan } = draft(model)
    plan.steps.unshift(inspection(model.parts[0]))
    expect(review(plan, model)[0]).toEqual([
      'Inspection precedes placement.',
      'Define an acceptance check.',
    ])
  })
  it('reuses edited instructions, highlights mesh changes, and drops removed parts', () => {
    const model = guideFixture()
    const { plan } = draft(model)
    plan.steps[0].instruction = 'Align to datum A.'
    const removed = model.parts.pop()
    model.parts[0].positions[4] += 0.25
    const next = draft(model, plan)
    expect(next.plan.steps[0].instruction).toBe('Align to datum A.')
    expect(next.changed).toEqual(['Base plate'])
    expect(next.removed).toEqual([removed?.key])
    expect(next.plan.steps).toHaveLength(model.parts.length)
  })
  it('reads size from the current part instead of copying a measurement into the saved instruction', () => {
    const model = guideFixture()
    const { plan } = draft(model)
    expect(plan.steps[0].instruction).toContain('Identify Base plate.')
    expect(plan.steps[0].instruction).not.toContain('130 × 84 × 9 mm')
  })
  it('flags old setup dimensions without rewriting author notes', () => {
    const model = guideFixture()
    const { plan } = draft(model)
    const original =
      'Identify Base plate (130 × 84 × 9 mm). Keep the holes clear.'
    plan.steps[0].instruction = original
    expect(review(plan, model)[0]).toEqual([])
    const base = model.parts[0]
    base.max[2] = 8
    for (let i = 2; i < base.positions.length; i += 3) {
      if (base.positions[i] === 9) {
        base.positions[i] = 8
      }
    }
    const updated = draft(model, plan)
    expect(updated.changed).toEqual(['Base plate'])
    expect(updated.plan.steps[0].instruction).toEqual(original)
    expect(review(updated.plan, model)[0]).toEqual([
      'Review the instruction for Base plate. It lists 130 × 84 × 9 mm, but the model measures 130 × 84 × 8 mm.',
    ])
    updated.plan.steps[0].instruction = 'Support on fixture (60 × 70 × 8 mm).'
    expect(review(updated.plan, model)[0]).toEqual([])
  })
  it('accepts round trips with inspection steps and rejects corrupt or mismatched plans', () => {
    const model = guideFixture()
    const { plan } = draft(model)
    plan.steps.push(inspection(model.parts[0]))
    const load = (steps: unknown) =>
      readPlan(JSON.stringify({ ...plan, steps }), model)
    expect(load(plan.steps)).toEqual(plan)
    expect(load([...plan.steps, plan.steps[0]])).toBeInstanceOf(Error)
    expect(load(plan.steps.slice(1))).toBeInstanceOf(Error)
    for (const value of [
      null,
      'bad',
      { seconds: -4 },
      { from: 'up' },
      { kind: 'print' },
      { instruction: 'a'.repeat(2001) },
    ]) {
      const steps = plan.steps.slice()
      expect(
        load([
          {
            ...steps[0],
            ...(typeof value === 'object' && value ? value : { part: value }),
          },
          ...steps.slice(1),
        ])
      ).toBeInstanceOf(Error)
    }
    expect(readPlan('{', model)).toBeInstanceOf(Error)
    expect(readPlan(' '.repeat(2_000_001), model)).toBeInstanceOf(Error)
  })
  it('escapes project labels and free text for the standalone guide', () => {
    expect(escapeText('<title>2" & 1\'</title>')).toBe(
      '&lt;title&gt;2&quot; &amp; 1&#39;&lt;/title&gt;'
    )
  })
})

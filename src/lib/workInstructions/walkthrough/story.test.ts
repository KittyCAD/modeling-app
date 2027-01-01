import { draft, inspection, review } from '@src/lib/workInstructions/sequence'
import { valveFixture, valvePlan } from '@src/lib/workInstructions/valve'
import { movie } from '@src/lib/workInstructions/walkthrough/mp4'
import {
  at,
  cameraAt,
  initial,
  place,
  stepCue,
  story,
} from '@src/lib/workInstructions/walkthrough/story'
import { Vector3 } from 'three'
import { describe, expect, it } from 'vitest'

describe('walkthrough', () => {
  const model = valveFixture()
  const plan = valvePlan(draft(model).plan)
  const s = story(model, plan)
  it('replays the work plan including inspections and tracks the active component', () => {
    expect(s.valve).toBe(true)
    expect(review(plan, model).flat()).toEqual([])
    expect(s.duration).toBe(58)
    expect(at(s, 0).chapter.kind).toBe('overview')
    expect(at(s, 7).cue.explode).toBe(1)
    expect(at(s, 18).cue.selected).toEqual(['solid:ball'])
    const middle = stepCue(s, 4, 0.5)
    expect(place(s, middle, s.parts[4]).offset.x).toBeCloseTo(-43.5)
    expect(place(s, middle, s.parts[5]).opacity).toBe(0)
    expect(place(s, middle, s.parts[0]).opacity).toBeLessThan(0.25)
    const ghost = place(s, { ...middle, ghost: true }, s.parts[5])
    expect(ghost.opacity).toBeGreaterThan(0)
    const inspect = story(model, {
      ...plan,
      steps: [...plan.steps, inspection(model.parts[0])],
    })
    expect(inspect.duration).toBe(61)
    expect(inspect.steps[12].step.kind).toBe('inspect')
    expect(
      place(inspect, stepCue(inspect, 12), inspect.parts[0]).offset.length()
    ).toBe(0)
  })
  it('moves the ball and spindle through a quarter turn while the body remains fixed', () => {
    const closed = at(s, 50).cue
    expect(closed.angle).toBe(90)
    const moving = s.parts.filter((p) => place(s, closed, p).rotation !== 0)
    expect(moving.map((i) => i.part.label)).toEqual([
      'ball',
      'stem',
      'handle',
      'lockNut',
    ])
    expect(place(s, closed, s.parts[4]).rotation).toBeCloseTo(-Math.PI / 2)
    expect(at(s, 53.7).cue.angle).toBe(0)
    expect(at(s, 58).chapter.kind).toBe('finish')
  })
  it('does not animate a joint on an edited design or an unrelated model', () => {
    const variants = {
      ...model,
      parts: model.parts.map((p) =>
        p.label === 'ball'
          ? { ...p, min: [-26, -25, -25] as [number, number, number] }
          : p
      ),
    }
    const v = story(variants, plan)
    expect(v.valve).toBe(false)
    expect(v.chapters.some((c) => c.kind === 'cycle')).toBe(false)
    expect(
      place(v, { ...initial, mode: 'Cycle', angle: 90 }, v.parts[4]).rotation
    ).toBe(0)
  })
  it('keeps the moving part and the separated assembly in the camera at each cut', () => {
    for (const aspect of [0.37, 0.71, 0.93, 1.3, 1.9, 2.1]) {
      for (let tick = 0; tick <= 58 * 4; tick++) {
        const { cue, orbit } = at(s, tick / 4)
        const view = cameraAt(s, cue, aspect, orbit)
        const yaw = (view.yaw * Math.PI) / 180,
          pitch = (view.pitch * Math.PI) / 180
        const facing = new Vector3(
          Math.sin(yaw) * Math.cos(pitch),
          -Math.cos(yaw) * Math.cos(pitch),
          Math.sin(pitch)
        )
        const right = new Vector3()
          .crossVectors(new Vector3(0, 0, 1), facing)
          .normalize()
        const up = new Vector3().crossVectors(facing, right)
        const focus = new Vector3(...view.center)
        for (const item of s.parts) {
          if (cue.mode === 'Steps' && !cue.selected.includes(item.part.key)) {
            continue
          }
          const { offset, rotation } = place(s, cue, item)
          const v = new Vector3()
          const a = item.part.positions
          for (let j = 0; j < a.length; j += 69) {
            v.fromArray(a, j)
              .applyAxisAngle(axis, rotation)
              .add(offset)
              .sub(focus)
            const ratio =
              (2 *
                Math.max(
                  Math.abs(v.dot(right)) / aspect,
                  Math.abs(v.dot(up))
                )) /
              view.scale
            if (ratio > 1) {
              expect(
                ratio,
                [aspect, tick / 4, item.part.label].join(' ')
              ).toBeLessThanOrEqual(1)
            }
          }
        }
      }
    }
  })
  it('writes a track whose first sample offset points to its AVC payload', async () => {
    const avc = Uint8Array.of(1, 66, 224, 40)
    const bytes = new Uint8Array(
      await movie({
        w: 1600,
        h: 900,
        fps: 24,
        config: avc,
        frames: [Uint8Array.of(17, 19)],
        keys: [1],
      }).arrayBuffer()
    )
    const text = new TextDecoder('latin1').decode(bytes)
    expect(text.slice(4, 8)).toBe('ftyp')
    const chunk = new DataView(bytes.buffer).getUint32(
      text.indexOf('stco') + 12
    )
    expect(chunk).toBe(text.indexOf('mdat') + 4)
    expect(bytes[chunk]).toBe(17)
    expect(text).toContain('avcC')
  })
})
const axis = new Vector3(0, 0, 1)

import { gifWriter } from '@src/lib/workInstructions/gif'
import { motionItems, phase } from '@src/lib/workInstructions/motion'
import { shadedFrame } from '@src/lib/workInstructions/palette'
import { draft, inspection, readPlan } from '@src/lib/workInstructions/sequence'
import {
  valveFixture,
  valveKcl,
  valvePlan,
} from '@src/lib/workInstructions/valve'
import { describe, expect, it } from 'vitest'

describe('exploded instructions', () => {
  it('retains distinct metal shades instead of quantizing to six red levels', () => {
    const rgba = Uint8ClampedArray.from(
      Array.from({ length: 52 }, (_, j) => [
        20 + 4 * j,
        38 + 4 * j,
        46 + 4 * j,
        255,
      ]).flat()
    )
    const { palette, indices } = shadedFrame(rgba)
    expect(new Set(indices).size).toBe(52)
    for (const [i, index] of indices.entries()) {
      expect(palette[index * 3]).toBe(rgba[i * 4])
    }
  })
  it('retains real parts and their travel when reopening a plan, with one callout per placement', () => {
    const model = valveFixture()
    const plan = valvePlan(draft(model).plan)
    const items = motionItems(model, plan)
    expect(items).toHaveLength(12)
    expect(items[0].move.length()).toBe(0)
    expect(
      items.find((item) => item.part.label === 'ball')?.move.x
    ).toBeLessThan(0)
    expect(
      items.find((item) => item.part.label === 'stem')?.move.z
    ).toBeGreaterThan(0)
    expect(
      items.find((item) => item.part.label === 'outletSeat')?.move.x
    ).toBeGreaterThan(0)
    plan.steps.push(inspection(model.parts[0]))
    expect(motionItems(model, plan)).toHaveLength(12)
    expect(readPlan(JSON.stringify(plan), model)).toEqual(plan)
    plan.steps[0].travel = -5
    expect(readPlan(JSON.stringify(plan), model)).toBeInstanceOf(Error)
    for (const p of model.parts) {
      expect(valveKcl()).toContain(`${p.label} = `)
    }
  })
  it('keeps the fully drawn assembly on screen until the loop restarts', () => {
    expect(phase('Draw', 0, 12)).toMatchObject({ labels: 0, draw: 0 })
    expect(phase('Draw', 0.35, 12).draw).toBe(1)
    for (const t of [0.55, 0.85, 1]) {
      expect(phase('Draw', t, 12)).toMatchObject({ draw: 1, labels: 1 })
    }
    expect(phase('Explode', 0, 12).move(2)).toBe(0)
    expect(phase('Explode', 0.5, 12).move(2)).toBe(1)
    expect(phase('Explode', 1, 12).move(2)).toBe(0)
    expect(phase('Assemble', 0.5, 12).move(1)).toBe(0)
    expect(phase('Assemble', 0.5, 12).move(9)).toBe(1)
  })
  it('writes a looping GIF, rejects partial frames and closes the stream', async () => {
    const writer = gifWriter(60, 1, true)
    const f = {
      width: 60,
      height: 1,
      data: new Uint8ClampedArray(240),
      colorSpace: 'srgb',
    } as ImageData
    expect(writer.add({ ...f, width: 30 }, 10)).toBe(false)
    expect(writer.add(f, 4)).toBe(true)
    f.data.fill(250)
    expect(writer.add(f, 196)).toBe(true)
    const gif = writer.finish()
    expect(gif.type).toBe('image/gif')
    const bytes = new Uint8Array(await gif.arrayBuffer())
    expect(new TextDecoder().decode(bytes.slice(0, 6))).toBe('GIF89a')
    expect(new TextDecoder().decode(bytes)).toContain('NETSCAPE2.0')
    expect(bytes.at(-1)).toBe(59)
  })
})

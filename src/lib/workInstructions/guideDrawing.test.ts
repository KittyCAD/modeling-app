import type { SolidMesh } from '@src/lib/kcl/scene/solidMeshes'
import { guideFixture } from '@src/lib/workInstructions/fixture'
import { guideFrame } from '@src/lib/workInstructions/guideDrawing'
import {
  approaches,
  direction,
  draft,
  type Step,
} from '@src/lib/workInstructions/sequence'
import { Vector3 } from 'three'
import { describe, expect, it } from 'vitest'

describe('printable guide framing', () => {
  const fixture = guideFixture()
  const part = fixture.parts[1]
  const prior = [fixture.parts[0]]
  const step: Step = {
    ...draft(fixture).plan.steps[1],
    part: part.key,
    travel: 52,
  }
  function corners(p: SolidMesh) {
    return [p.min[0], p.max[0]].flatMap((x) =>
      [p.min[1], p.max[1]].flatMap((y) =>
        [p.min[2], p.max[2]].map((z) => new Vector3(x, y, z))
      )
    )
  }
  it.each(approaches)(
    'keeps both the assembly and approach from %s in view',
    (from) => {
      const { camera, arrow } = guideFrame(
        part,
        prior,
        { ...step, from },
        600 / 570
      )
      if (!arrow) {
        throw Error('Missing approach')
      }
      expect(arrow.direction.dot(new Vector3(...direction(from)))).toBe(-1)
      expect(
        camera.getWorldDirection(new Vector3()).dot(arrow.direction)
      ).toBeGreaterThan(0.5)
      const tip = arrow.start
        .clone()
        .addScaledVector(arrow.direction, arrow.length)
      for (const v of [...prior, part]
        .flatMap(corners)
        .concat(arrow.start, tip)) {
        const p = v.clone().project(camera)
        expect(
          Math.max(Math.abs(p.x), Math.abs(p.y), Math.abs(p.z))
        ).toBeLessThan(0.94)
      }
      expect(
        tip.project(camera).distanceTo(arrow.start.project(camera))
      ).toBeGreaterThan(0.08)
    }
  )
  it('fits a small rear fastener independently of the previous work', () => {
    const a = guideFrame(part, prior, step, 600 / 570)
    const b = guideFrame(part, [], step, 358 / 570)
    const ndc = corners(part).map((p) => p.project(b.camera))
    expect(
      Math.max(...ndc.map((p) => Math.max(Math.abs(p.x), Math.abs(p.y))))
    ).toBeGreaterThan(0.87)
    expect(b.camera.right - b.camera.left).toBeLessThan(
      a.camera.right - a.camera.left
    )
    expect(b.arrow).toBeUndefined()
  })
  it('omits direction arrows on fixed placements and inspection sheets', () => {
    expect(
      guideFrame(part, prior, { ...step, travel: 0 }, 1).arrow
    ).toBeUndefined()
    expect(
      guideFrame(part, prior, { ...step, kind: 'inspect' }, 1).arrow
    ).toBeUndefined()
  })
})

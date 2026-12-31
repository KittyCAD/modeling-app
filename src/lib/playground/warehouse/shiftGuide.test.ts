import { shiftGuide } from '@src/lib/playground/warehouse/shiftGuide'
import { guideFloor, landing, start } from '@src/lib/playground/warehouse/site'
import { Group, Scene, Vector3 } from 'three'
import { expect, it, vi } from 'vitest'

const animate = vi.fn()
vi.mock('@src/lib/playground/warehouse/keeper', () => ({
  createKeeper: () => ({ root: new Group(), animate }),
}))

it('keeps the guide beside the player when looking at all three portals', () => {
  const guide = shiftGuide(new Scene(), [], start, guideFloor)
  const pose = landing('portals')!
  guide.place(pose)
  const keeper = guide.view()
  expect(keeper.x).toBeCloseTo(pose.x)
  expect(Math.abs(keeper.y - pose.y)).toBeGreaterThan(1)
})

it('replaces the arrival wave with a brief salute and allows a new wave', () => {
  const guide = shiftGuide(new Scene(), [], start, guideFloor)
  const eye = new Vector3()
  function gestureAfter(dt: number) {
    guide.update(dt, start, eye)
    return animate.mock.lastCall?.[6]
  }
  expect(gestureAfter(0)).toBe('wave')
  guide.command('salute', start)
  expect(gestureAfter(1.9)).toBe('salute')
  expect(gestureAfter(0.2)).toBe('idle')
  guide.command('wave', start)
  expect(gestureAfter(2.1)).toBe('wave')
  expect(gestureAfter(1.3)).toBe('idle')
})

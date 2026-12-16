import { expect, it, vi } from 'vitest'
import { createCamControls } from '@src/lib/cam/debug'
import { Vector3 } from 'three'
import { executeFacing, planarFace, sample } from '@src/lib/cam/facing'
import { requireSuccess } from '@src/lib/editors/testViews'
import type { Planner } from '@src/lib/cam/planner'

const a = new Vector3(12, 2, 3)
const b = new Vector3(12, 6, 3)
const c = new Vector3(12, 6, 13)
const d = new Vector3(12, 2, 13)
const settings = {
  diameter: 4,
  stepover: 0.5,
  direction: [0, 0, 1] as [number, number, number],
}

it('places the cutter on a vertical STEP face and scrubs by distance through a semicircle', () => {
  const face = requireSuccess(
    planarFace({ id: 1, uuid: null }, [a, b, c, a, c, d])
  )
  const planner = vi.fn<Planner>(() => [
    { kind: 'rapid', x: 0, y: 0 },
    { kind: 'line', x: 0, y: 10 },
    { kind: 'cw', x: 2, y: 10 },
    { kind: 'line', x: 2, y: 0 },
  ])
  const path = requireSuccess(executeFacing(face, settings, planner))
  expect(planner).toHaveBeenCalledWith(4, 10, settings)
  expect(sample(path, 0).point).toEqual(a)
  expect(sample(path, 0.5).point.z).toBeCloseTo(14)
  expect(sample(path, 1).point).toEqual(new Vector3(12, 4, 3))
  expect(path.length).toBeCloseTo(20 + Math.PI, 2)
  expect(path.positions.every((p) => p.x === 12)).toBe(true)
  const controls = createCamControls()
  controls.run('inspect')
  controls.path.value = path
  controls.cursor.value = { fraction: 0.5 }
  controls.run('next')
  expect(
    sample(path, controls.cursor.value.fraction).point.distanceTo(
      new Vector3(12, 4, 13)
    )
  ).toBeLessThan(1e-8)
  controls.run('previous')
  expect(
    sample(path, controls.cursor.value.fraction).point.distanceTo(d)
  ).toBeLessThan(1e-8)
  controls.run('previous')
  expect(controls.available('previous')).toBe(false)
  expect(planner).toHaveBeenCalledTimes(1)
})

it('rejects curved surfaces and directions perpendicular to the face before planning', () => {
  expect(
    planarFace({ id: 0, uuid: null }, [a, b, c, a, c, new Vector3(10, 2, 13)])
  ).toBeInstanceOf(Error)
  const face = requireSuccess(planarFace({ id: 2, uuid: 'face' }, [a, b, c]))
  const planner = vi.fn<Planner>()
  expect(
    executeFacing(face, { ...settings, direction: [1, 0, 0] }, planner)
  ).toBeInstanceOf(Error)
  expect(planner).not.toHaveBeenCalled()
})

it('steps through coincident planner endpoints without advancing travel', () => {
  const face = requireSuccess(planarFace({ id: 2, uuid: null }, [a, b, c]))
  const path = requireSuccess(
    executeFacing(face, settings, () => [
      { kind: 'rapid', x: 0, y: 0 },
      { kind: 'line', x: 0, y: 0 },
      { kind: 'line', x: 0, y: 10 },
    ])
  )
  const controls = createCamControls()
  controls.run('inspect')
  controls.path.value = path
  controls.run('next')
  expect(controls.moveIndex(path.trace.fractions)).toBe(1)
  expect(controls.cursor.value.fraction).toBe(0)
  controls.run('next')
  expect(controls.cursor.value.fraction).toBe(1)
  expect(controls.available('next')).toBe(false)
})

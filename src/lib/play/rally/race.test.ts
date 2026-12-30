import { it, expect } from 'vitest'
import { act, readTrack, startGrid, step } from '@src/lib/play/rally/race'

const track = { title: 'Slalom', rows: ['.*.', '*X.', 'X*.'] }

it('steers through a course, awards each coin once and crosses the finish', () => {
  const race = startGrid()
  act(race, 'toggle')
  step(race, track, 2)
  act(race, 'left')
  step(race, track, 2.1)
  act(race, 'right')
  step(race, track, 5)
  expect(race).toMatchObject({
    phase: 'finished',
    coins: 3,
    lives: 2,
    passed: 3,
  })
  act(race, 'restart')
  expect(race).toEqual(startGrid())
})
it('keeps state per copy and stops immediately on pause and on a second crash', () => {
  const a = startGrid()
  const b = startGrid()
  act(a, 'toggle')
  step(a, track, 4)
  act(a, 'pause')
  step(a, track, 9)
  expect(a).toMatchObject({ phase: 'paused', lives: 1, coins: 1, passed: 2 })
  act(a, 'toggle')
  act(a, 'left')
  act(a, 'left')
  step(a, track, 8)
  expect(a).toMatchObject({ phase: 'crashed', lives: 0, lane: 0 })
  expect(b).toEqual(startGrid())
})
it('uses actual position and clamps the car to the road', () => {
  const race = startGrid()
  act(race, 'toggle')
  step(race, track, 1.96)
  act(race, 'right')
  act(race, 'right')
  step(race, track, 0.06)
  expect(race.coins).toBe(1)
  expect(race.lane).toBe(2)
})
it('validates game data before starting', () => {
  expect(readTrack(track)).toEqual(track)
  for (const rows of [
    [],
    ['**.'],
    ['XXX'],
    ['*'],
    ['.o*'],
    [null],
    Array(65).fill('.*.'),
  ]) {
    expect(readTrack({ title: 'race', rows })).toBeInstanceOf(Error)
  }
  expect(readTrack('{')).toBeInstanceOf(Error)
})

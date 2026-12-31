import schedule from '@src/lib/playground/warehouse/building.json'
import { droidLine } from '@src/lib/playground/warehouse/droidLine'
import {
  buildingModel,
  landing,
  start,
  walkable,
} from '@src/lib/playground/warehouse/site'
import { MeshBasicMaterial } from 'three'
import { assert, expect, it } from 'vitest'

const model = buildingModel(schedule.families, {
  steel: new MeshBasicMaterial(),
})
const guide = { x: 11.04, y: 20.62 }
const dt = 1 / 20

it('moves totes through both conveyors to dispatch without losing cargo or blocking the aisle', () => {
  const walls = [...model.walls]
  const line = droidLine(walls)
  const { tables, units } = line
  expect(line.view().map((d) => [d.from, d.to])).toEqual([
    ['m01', 'a01'],
    ['a01', 'p01'],
    ['p01', 'd02'],
  ])
  const onBelt = (i: number) => Number(tables[i].progress >= 0)
  expect(units.filter((d) => d.loaded).length + onBelt(1) + onBelt(2)).toBe(3)
  for (const id of ['hall', 'm01', 'a01', 'pack', 'shipping']) {
    const { x, y } = landing(id)!
    expect(walkable(x, y, walls)).toBe(true)
  }

  for (let frame = 0; frame < 240 / dt; frame++) {
    line.update(dt, start, guide)
    if (frame % 20 === 0) {
      const { x, y, yaw } = line.lookout()
      assert(walkable(x, y, walls), 'Travel landed in equipment')
      assert(units.every((u) => Math.hypot(x - u.x, y - u.y) > 1))
      assert(
        units.some((u) => {
          const range = Math.hypot(x - u.x, y - u.y)
          return (
            range < 4 &&
            Math.abs(Math.sin(yaw) * range - (x - u.x)) < 0.01 &&
            Math.abs(Math.cos(yaw) * range - (u.y - y)) < 0.01
          )
        }),
        'Travel missed the crew'
      )
    }
    for (const [i, unit] of units.entries()) {
      assert(walkable(unit.x, unit.y, walls), 'Courier entered a wall or table')
      for (let j = 0; j < i; j++) {
        const other = units[j]
        assert(
          Math.hypot(unit.x - other.x, unit.y - other.y) >= 1,
          'Couriers collided'
        )
      }
      if (i === 0) continue
      // Each belt starts with one tote and receives the previous courier's drops.
      const received = 1 + units[i - 1].deliveries
      const accounted = unit.deliveries + Number(unit.loaded) + onBelt(i)
      assert(
        received === accounted,
        'Tote duplicated or overwritten during transfer'
      )
    }
  }
  for (const unit of line.view()) expect(unit.deliveries).toBeGreaterThan(2)
})

it.each(['player', 'guide'])(
  'waits for the %s, then resumes the same delivery',
  (who) => {
    const line = droidLine([...model.walls])
    const [unit] = line.units
    const person = { x: unit.x - 2, y: unit.y }
    for (let i = 0; i < 4 / dt; i++)
      line.update(
        dt,
        who === 'player' ? person : start,
        who === 'guide' ? person : guide
      )
    expect(unit).toMatchObject({ loaded: true, waiting: true, speed: 0 })
    expect(unit.x - person.x).toBeGreaterThanOrEqual(1)
    expect(unit.x - person.x).toBeLessThan(1.1)
    expect(line.clear(unit.x, unit.y, person)).toBe(false)
    expect(line.clear(unit.x - 0.15, unit.y, unit)).toBe(true)

    for (let i = 0; i < 2 / dt; i++) line.update(dt, start, guide)
    expect(unit.x).toBeLessThan(person.x)
    expect(unit).toMatchObject({ job: 'deliver', loaded: true, waiting: false })
  }
)

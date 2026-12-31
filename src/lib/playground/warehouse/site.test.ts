import schedule from '@src/lib/playground/warehouse/building.json'
import pallet from '@src/lib/playground/warehouse/pallet.json'
import {
  bays,
  buildingModel,
  grade,
  landing,
  start,
  stationAt,
  stationModel,
  walkable,
} from '@src/lib/playground/warehouse/site'
import { MeshBasicMaterial, Box3, Vector3 } from 'three'
import { expect, it } from 'vitest'

const materials = { steel: new MeshBasicMaterial() }
const model = buildingModel(schedule.families, materials)
const open = (x: number, y: number) => walkable(x, y, model.walls)

it('uses the model for walls, columns, dock doors and the seven open thresholds', () => {
  for (const x of [0, 96]) {
    expect(open(x === 0 ? -0.375 : 96.375, 12)).toBe(false)
    for (const y of [6, 54])
      for (const offset of [-1, -0.5, 0, 0.5, 1])
        expect(open(x + offset, y)).toBe(true)
  }
  for (const y of [0, 60]) {
    expect(open(15, y === 0 ? -0.375 : 60.375)).toBe(false)
    for (const offset of [-1, -0.5, 0, 0.5, 1])
      expect(open(42, y + offset)).toBe(true)
  }
  for (const y of [19, 21, 23]) expect(open(-0.4, y)).toBe(true)
  for (const x of [66, 78, 90]) expect(open(x, -0.35)).toBe(false)
  expect(open(12, 30)).toBe(false)
  expect(open(42, 30)).toBe(true)
  expect(grade(78, -10)).toBe(-1.2)
  expect(grade(78, -51)).toBeCloseTo(0)
  expect(open(60, -17)).toBe(false)
})
it('keeps the entry and every station clear with independent nonoverlapping bays', () => {
  expect(open(start.x, start.y)).toBe(true)
  for (const id of ['main', ...bays.map((b) => b.id)]) {
    const { x, y } = landing(id)!
    expect(open(x, y)).toBe(true)
    expect(stationAt(x, y)).toBe(id)
  }
  for (const a of bays)
    for (const b of bays) {
      if (a === b) continue
      expect(
        a.x + a.width <= b.x ||
          b.x + b.width <= a.x ||
          a.y + a.depth <= b.y ||
          b.y + b.depth <= a.y
      ).toBe(true)
    }
})
it('places a metre-scale KCL payload in the correct station with north toward -Z', () => {
  const m = buildingModel(stationModel(bays[1], pallet.families), materials)
  const box = new Box3().setFromObject(m.building)
  const center = box.getCenter(new Vector3())
  expect(center.x).toBeCloseTo(22)
  expect(center.z).toBeCloseTo(-41.5)
  expect(box.min.y).toBeCloseTo(0)
  expect(box.max.y).toBeCloseTo(0.144)
  expect(walkable(22, 41.5, m.walls)).toBe(false)
  expect(walkable(22, 35, m.walls)).toBe(true)
})

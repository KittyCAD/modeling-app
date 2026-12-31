import schedule from '@src/lib/playground/warehouse/building.json'
import pallet from '@src/lib/playground/warehouse/pallet.json'
import {
  bays,
  buildingModel,
  crossesPortal,
  grade,
  landing,
  portalAt,
  portals,
  poster,
  start,
  stationAt,
  stationModel,
  walkable,
  width,
} from '@src/lib/playground/warehouse/site'
import { MeshBasicMaterial, Box3, Vector3 } from 'three'
import { expect, it } from 'vitest'

const materials = { steel: new MeshBasicMaterial() }
const model = buildingModel(schedule.families, materials)
const open = (x: number, y: number) => walkable(x, y, model.walls)

it('uses the model for walls, columns, dock doors and the seven open thresholds', () => {
  for (const x of [0, 60]) {
    expect(open(x === 0 ? -0.375 : 60.375, 12)).toBe(false)
    for (const y of [4, 44])
      for (const offset of [-1, -0.5, 0, 0.5, 1])
        expect(open(x + offset, y)).toBe(true)
  }
  for (const y of [0, 48]) {
    expect(open(15, y === 0 ? -0.375 : 48.375)).toBe(false)
    for (const offset of [-1, -0.5, 0, 0.5, 1])
      expect(open(6, y + offset)).toBe(true)
  }
  for (const y of [18, 20, 22]) expect(open(-0.4, y)).toBe(true)
  for (const x of [42, 54]) expect(open(x, -0.35)).toBe(false)
  expect(open(12, 24)).toBe(false)
  expect(open(42, 24)).toBe(true)
  expect(grade(42, -10)).toBe(-1.2)
  expect(grade(42, -51)).toBeCloseTo(0)
  expect(open(36, -17)).toBe(false)
})
it('keeps office and packaging accessible while including glazing and benches in collision checks', () => {
  for (const id of ['arrival', 'pack', 'yard', 'shipping']) {
    const { x, y } = landing(id)!
    expect(open(x, y)).toBe(true)
  }
  expect(open(3, 33.5)).toBe(true)
  expect(open(11, 33.5)).toBe(false)
  expect(open(30, 11)).toBe(false)
  expect(model.overhead.getObjectByName('officeRoof')).toBeDefined()
  expect(model.overhead.getObjectByName('overheadDoor')).toBeDefined()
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
it('keeps the three DFM openings walkable and separate from project bays', () => {
  expect(portals.map((p) => p.id)).toEqual(['t01', 't02', 't03'])
  const overview = landing('portals')!
  expect(open(overview.x, overview.y)).toBe(true)
  expect(stationAt(overview.x, overview.y)).toBeUndefined()
  expect(open(poster!.x, poster!.y)).toBe(false)
  expect(open(poster!.x - 2, poster!.y)).toBe(true)
  expect(open(poster!.x, 44)).toBe(true)
  for (const pad of portals) {
    const pose = landing(pad.id)!
    expect(pose.yaw).toBeCloseTo(-Math.PI / 2)
    expect(pose.x).toBeLessThan(pad.gateX)
    expect(portalAt(pose.x, pose.y)).toBe(pad)
    for (let x = pose.x; x <= width - 1.75; x += 0.25) {
      expect(open(x, pose.y)).toBe(true)
      expect(stationAt(x, pose.y)).toBeUndefined()
    }
    for (const side of [-1, 1]) {
      expect(open(pad.gateX, pose.y + side * 1.4)).toBe(false)
      expect(open(pad.gateX, pose.y + side * 0.8)).toBe(true)
    }
  }
  for (let y = 26; y <= 44; y += 0.25) {
    expect(open(width - 1.75, y)).toBe(true)
    expect(portalAt(width - 1.75, y)).toBeUndefined()
  }
})
it('only triggers linked portals when crossing the doorway, in either direction', () => {
  const pad = portals[0]
  const { gateX: x, centerY: y } = pad
  expect(crossesPortal(pad, x - 0.2, x + 0.2, y)).toBe(false)
  for (const linked of [
    { ...pad, linked: true },
    { ...pad, destination: 'welding' },
  ]) {
    expect(crossesPortal(linked, x - 0.2, x, y)).toBe(true)
    expect(crossesPortal(linked, x, x + 0.2, y)).toBe(false)
    expect(crossesPortal(linked, x + 0.2, x - 0.2, y)).toBe(true)
    expect(crossesPortal(linked, x + 0.2, x - 0.2, y + 1.6)).toBe(false)
    expect(crossesPortal(linked, x, x, y)).toBe(false)
  }
})
it('places a metre-scale KCL payload in the correct station with north toward -Z', () => {
  const m = buildingModel(stationModel(bays[1], pallet.families), materials)
  const box = new Box3().setFromObject(m.building)
  const center = box.getCenter(new Vector3())
  expect(center.x).toBeCloseTo(30)
  expect(center.z).toBeCloseTo(-34)
  expect(box.min.y).toBeCloseTo(0)
  expect(box.max.y).toBeCloseTo(0.144)
  expect(walkable(30, 34, m.walls)).toBe(false)
  expect(walkable(30, 29, m.walls)).toBe(true)
})

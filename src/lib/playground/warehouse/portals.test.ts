import schedule from '@src/lib/playground/warehouse/building.json'
import {
  bays,
  buildingModel,
  landing,
  portalAt,
  portalCapacity,
  portals,
  stationAt,
  walkable,
  width,
} from '@src/lib/playground/warehouse/site'
import { MeshBasicMaterial } from 'three'
import { expect, it, vi } from 'vitest'

vi.mock('@src/lib/playground/warehouse/portals.json', () => ({
  default: {
    t02: { label: 'Press shop', destination: 'press-shop' },
    t03: { destination: '../outside' },
    t06: { destination: 'm08' },
    t05: {},
    t04: { label: 'Welding', destination: 'welding' },
    t07: { label: 'Outside the floor plan' },
    m01: { label: 'Conflicting ID' },
  },
}))

it('preserves fixed frames and assigns new ones by ID within floor capacity', () => {
  expect(portalCapacity).toBe(6)
  expect(portals.map((p) => [p.id, p.defaultLabel, p.destination])).toEqual([
    ['t01', 'Portal 1', undefined],
    ['t02', 'Press shop', 'press-shop'],
    ['t03', 'Portal 3', undefined],
    ['t04', 'Welding', 'welding'],
    ['t05', 'Portal 5', undefined],
    ['t06', 'Portal 6', undefined],
  ])
})

it('keeps extra frames clear of workstations, other gates and the north walkway', () => {
  const { walls } = buildingModel(schedule.families, {
    steel: new MeshBasicMaterial(),
  })
  for (const pad of portals.filter((p) => p.extra)) {
    const start = landing(pad.id)!
    for (let x = start.x; x <= pad.x + pad.width; x += 0.25) {
      expect(walkable(x, start.y, walls)).toBe(true)
      expect(stationAt(x, start.y)).toBeUndefined()
    }
    expect(portalAt(pad.gateX, start.y)).toBe(pad)
    for (const bay of [...bays, ...portals]) {
      if (pad === bay) continue
      expect(
        pad.x >= bay.x + bay.width ||
          pad.x + pad.width <= bay.x ||
          pad.y >= bay.y + bay.depth ||
          pad.y + pad.depth <= bay.y
      ).toBe(true)
    }
  }
  for (let x = 0; x <= width; x += 0.25) {
    expect(walkable(x, 44, walls)).toBe(true)
    expect(portalAt(x, 44)).toBeUndefined()
  }
})

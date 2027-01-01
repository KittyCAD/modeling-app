import { sample } from '@src/lib/laserNesting/example'
import { dxf, pack, paths, svg } from '@src/lib/laserNesting/export'
import {
  area,
  box,
  type Loop,
  type Profile,
} from '@src/lib/laserNesting/geometry'
import {
  insideSheet,
  move,
  nest,
  type Order,
  overlap,
  type Result,
  replaceCut,
  rotate,
  type Stock,
  standard,
} from '@src/lib/laserNesting/nest'
import JSZip from 'jszip'
import { describe, expect, it } from 'vitest'

const rectangle = (
  w: number,
  h: number,
  key = 'A',
  thickness = 3
): Profile => ({
  loops: [
    [
      [0, 0],
      [w, 0],
      [w, h],
      [0, h],
    ],
  ],
  width: w,
  height: h,
  area: w * h,
  key,
  label: key,
  thickness,
})
function run(orders: Order[], patch: Partial<Stock> = {}) {
  const result = nest(orders, { ...standard, ...patch })
  expect(result).not.toBeInstanceOf(Error)
  return result as Result
}
function verify(result: Result, expected: number) {
  const ids: string[] = []
  for (const sheet of result.sheets) {
    for (const cut of sheet.cuts) {
      ids.push(cut.id)
      const actual = box(cut.loops)
      expect(actual.left).toBeCloseTo(cut.x, 5)
      expect(actual.bottom).toBeCloseTo(cut.y, 5)
      expect(insideSheet(cut, result.stock)).toBe(true)
      for (const other of sheet.cuts) {
        if (other.id !== cut.id) {
          expect(overlap(cut, other, result.stock)).toBe(false)
        }
      }
    }
  }
  expect(ids).toHaveLength(expected)
  expect(new Set(ids).size).toBe(expected)
}
describe('sheet planner', () => {
  it('fits rotated parts and respects roll direction and invalid input', () => {
    const job = [{ profile: rectangle(64, 36), quantity: 1 }]
    const s = { ...standard, width: 48, height: 80 }
    expect(run(job, s).sheets[0].cuts[0].rotation).toBe(90)
    expect(nest(job, { ...s, rotation: 'Grain locked' })).toBeInstanceOf(Error)
    expect(nest(job, { ...s, kerf: NaN })).toBeInstanceOf(Error)
    expect(nest([{ ...job[0], quantity: 251 }], s)).toBeInstanceOf(Error)
  })
  it('fits two overlapping bounding boxes using their true profiles', () => {
    const l: Loop = [
      [0, 0],
      [50, 0],
      [50, 12],
      [12, 12],
      [12, 50],
      [0, 50],
    ]
    const p = { ...rectangle(50, 50), loops: [l], area: area([l]) }
    const result = run([{ profile: p, quantity: 2 }], {
      width: 66,
      height: 66,
      margin: 1,
      gap: 1,
    })
    verify(result, 2)
    expect(result.sheets).toHaveLength(1)
  })
  it('allows explicit part-in-hole nesting and cuts nested paths first', () => {
    const p = rectangle(80, 80)
    p.loops.push([
      [10, 10],
      [10, 70],
      [70, 70],
      [70, 10],
    ])
    p.area = area(p.loops)
    const orders = [
      { profile: p, quantity: 1 },
      { profile: rectangle(45, 45, 'B'), quantity: 1 },
    ]
    const stock = { width: 90, height: 90 }
    expect(run(orders, stock).sheets).toHaveLength(2)
    const result = run(orders, { ...stock, inside: true })
    verify(result, 2)
    expect(result.sheets).toHaveLength(1)
    expect(paths(result.sheets[0]).map((p) => p.part.key)).toEqual([
      'B',
      'A',
      'A',
    ])
  })
  it('splits stock thicknesses and protects manual placements', () => {
    const job = [
      { profile: rectangle(64, 36), quantity: 3 },
      { profile: rectangle(25, 25, 'B', 4), quantity: 2 },
    ]
    const result = run(job)
    expect(result.sheets.map((s) => s.thickness)).toEqual([3, 4])
    const a = result.sheets[0].cuts[0]
    const b = result.sheets[0].cuts[1]
    expect(replaceCut(result, 0, move(a, b.x, b.y))).toBeInstanceOf(Error)
    expect(replaceCut(result, 0, move(a, -1, 4))).toBeInstanceOf(Error)
    const edited = replaceCut(result, 0, move(rotate(a, result.stock), 12, 97))
    expect(edited).not.toBeInstanceOf(Error)
    verify(edited as Result, 5)
    expect(a.x).toBe(5)
  })
  it('nests a larger batch with no duplicates and repeatable layouts', () => {
    const job = sample().map((profile) => ({ profile, quantity: 8 }))
    const specs = { kerf: 0.12, margin: 4, gap: 2, width: 230, height: 180 }
    const result = run(job, specs)
    verify(result, 24)
    expect(result.sheets.length).toBeGreaterThan(1)
    expect(run(job, specs)).toEqual(result)
  }, 20000)
  it('preserves 250 distinct instances over several sheets', () => {
    const result = run([{ profile: rectangle(33, 24), quantity: 250 }], {
      rotation: 'Fixed',
    })
    verify(result, 250)
  }, 20000)
  it('exports mm, closed paths, no stock border, and one manifest entry per instance', async () => {
    const result = run([{ profile: sample()[1], quantity: 2 }])
    const sheet = result.sheets[0]
    const data = dxf(sheet)
    expect(data).toContain('$INSUNITS\r\n70\r\n4')
    expect(data.match(/LWPOLYLINE/g)).toHaveLength(12)
    expect(data.match(/\r\n70\r\n1\r\n10/g)).toHaveLength(12)
    expect(svg(sheet, result.stock)).toContain('width="300mm" height="200mm"')
    expect(svg(sheet, result.stock).match(/<path /g)).toHaveLength(12)
    const zip = await JSZip.loadAsync(await (await pack(result)).arrayBuffer())
    const csv = await zip.file('parts.csv')?.async('string')
    expect(csv?.split('\r\n')).toHaveLength(4)
    expect(Object.keys(zip.files)).toHaveLength(5)
  })
})

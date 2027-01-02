import { ribSheet } from '@src/lib/aircraft/ribSheet'
import { describe, expect, it } from 'vitest'
import fc from 'fast-check'
import {
  analyze,
  planform,
  polar,
  profiles,
  shortlist,
  searchPairs,
  speedSweep,
} from '@src/lib/aircraft/analysis'
import {
  profile,
  sectionPoint,
  sparMargin,
  templates,
  wing,
} from '@src/lib/aircraft/design'
import { aircraftKcl } from '@src/lib/aircraft/kcl'
import { readAircraft } from '@src/lib/aircraft/document'
import { previewGeometry } from '@src/lib/aircraft/previewGeometry'

const d = templates[0]
describe('Airfoil geometry', () => {
  it.each(templates)(
    'previews the full $template span with either skin or structure',
    (design) => {
      for (const frame of [false, true]) {
        const mesh = previewGeometry(design, frame)
        mesh.computeBoundingBox()
        expect(mesh.boundingBox?.min.y).toBeCloseTo(-design.span / 2)
        expect(mesh.boundingBox?.max.y).toBeCloseTo(design.span / 2)
        expect(mesh.getAttribute('normal').array.every(Number.isFinite)).toBe(
          true
        )
        mesh.dispose()
      }
    }
  )

  it('uses the NACA mean line and closes the trailing edge', () => {
    for (const code of profiles) {
      const shape = profile(code)
      expect(shape).toHaveLength(64)
      expect(shape[0][0]).toBeCloseTo(1, 8)
      expect(shape[0][1]).toBeCloseTo(0, 8)
      expect(shape[32][0]).toBeCloseTo(0, 8)
      expect(shape[32][1]).toBeCloseTo(0, 8)
    }
    expect(sectionPoint('2412', 0.4, 0)).toEqual([0.4, 0.02])
    expect(sectionPoint('0012', 0.3, 1)[1]).toBeCloseTo(0.06, 3)
  })
  it('interpolates matching points on the loft, including twist and sweep', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: -5, max: 38 }),
        fc.integer({ min: 0, max: 6 }),
        fc.integer({ min: 0, max: 63 }),
        (sweep, washout, i) => {
          const w = wing({ ...d, sweep, washout })
          const start = w.section(0)[i]
          const end = w.section(1)[i]
          expect(w.section(0.5)[i][0]).toBeCloseTo((start[0] + end[0]) / 2)
          expect(w.section(0.5)[i][1]).toBeCloseTo((start[1] + end[1]) / 2)
        }
      )
    )
  })
  it('finds interference at the thinner tip even with room at the root', () => {
    const s = { ...d, root: '0018', tip: '0009', spar: 20 }
    expect(sparMargin(s)).toBeLessThan(0)
    expect(sparMargin({ ...s, tip: s.root })).toBeGreaterThan(0)
  })
})
describe('Cruise estimates', () => {
  it('looks up NeuralFoil values and refuses to extrapolate', () => {
    expect(profiles).toHaveLength(32)
    expect(polar('2412', 200000)?.(4)).toMatchObject({
      cl: 0.7316,
      cd: 0.011605,
    })
    expect(polar('2412', 29999)).toBeUndefined()
    expect(polar('2412', 2000001)).toBeUndefined()
    expect(polar('2412', 200000)?.(19)).toBeUndefined()
    expect(polar('0012', 200000)?.(0)?.cl).toBeCloseTo(0, 2)
  })
  it.each(templates)(
    'matches weight at $template cruise and accounts for energy',
    (design) => {
      const f = analyze(design)
      if (f.error || f.watts === undefined) throw new Error(f.error)
      expect(f.drag * f.ratio).toBeCloseTo(design.mass * 9.80665)
      expect((f.watts * f.minutes) / 60).toBeCloseTo(design.battery)
      expect(f.range).toBeCloseTo(f.minutes * design.speed * 0.06)
      expect(f.angle).toBeGreaterThan(-8)
      expect(f.watts).toBeGreaterThan(0)
      expect(sparMargin(design)).toBeGreaterThan(0)
      expect(
        speedSweep(design).find((row) => row.speed === design.speed)?.result
      ).toEqual(f)
    }
  )
  it('isolates drag area and rejects physically unreachable cases', () => {
    const { pressure, area } = planform(d)
    expect(area).toBeCloseTo(0.48664, 5)
    expect(analyze({ ...d, extraDrag: 100 }).bodyDrag).toBeCloseTo(
      pressure / 100
    )
    expect(analyze({ ...d, mass: 20, speed: 6 }).watts).toBeUndefined()
    expect(analyze({ ...d, chord: 120, speed: 6, taper: 30 }).error).toMatch(
      /Reynolds/
    )
  })
  it('ranks comparable designs with enough room ahead of interference', () => {
    const rows = shortlist({ ...d, spar: 20 })
    const good = rows.filter((row) => row.eligible)
    expect(good.length).toBeGreaterThan(0)
    expect(good.length).toBeLessThan(rows.length)
    expect(rows.slice(0, good.length)).toEqual(good)
    expect(good.every((row) => row.clearance >= 0)).toBe(true)
    const power = good.map((r) => r.result.watts ?? Infinity)
    expect(power).toEqual([...power].sort((a, b) => a - b))
  })
})
describe('KCL transfer', () => {
  it.each(templates)(
    'hides all construction profiles on $template',
    (design) => {
      for (const frame of [false, true]) {
        const source = aircraftKcl(design, frame)
        const circles = frame ? 2 : 1
        expect(source.match(/sketch\(on =/g)).toHaveLength(circles + 1)
        expect(source).toContain('hide(sk)\n  return sk')
        expect(
          source.match(/hide\(\[sk, disk\]\)\n  return disk/g)
        ).toHaveLength(circles)
        expect(readAircraft(source.replace('hide(sk)', ''))).toBeUndefined()
      }
    }
  )

  it.each(templates)(
    'recognizes $template and protects subsequent manual edits',
    (design) => {
      for (const frame of [false, true]) {
        const source = aircraftKcl(design, frame)
        expect(source).toContain('kclVersion = 3.0')
        expect(source).not.toContain('startSketchOn')
        expect(source).toContain(frame ? 'starboardSpar' : 'starboardWing')
        expect(source.includes('portTail')).toBe(Boolean(design.tailSpan))
        expect(readAircraft(source)).toEqual({ design, frame })
        expect(readAircraft(source + '// changes')).toBeUndefined()
        expect(
          readAircraft(source.replace('wingSpan = ', 'wingSpan = 2 * '))
        ).toBeUndefined()
        expect(
          readAircraft(source.replace('"ribs":7', '"ribs":999999'))
        ).toBeUndefined()
      }
    }
  )
})

it('checks all root and tip combinations and cancels superseded studies', async () => {
  const controller = new AbortController()
  const rows = await searchPairs(d, controller.signal)
  if (!rows) throw new Error('Missing search results')
  expect(rows.length).toBe(1024)
  expect(new Set(rows.map((r) => r.design.root + r.design.tip)).size).toBe(1024)
  expect(rows[0].eligible).toBe(true)
  expect(rows[0].result.watts).toBeLessThanOrEqual(
    shortlist(d)[0].result.watts ?? Infinity
  )
  const pending = searchPairs(d, controller.signal)
  controller.abort()
  expect(await pending).toBeUndefined()
})
it('exports closed rib outlines at full scale, with separate reference geometry', () => {
  const sheet = ribSheet(d)
  expect(sheet.match(/LWPOLYLINE/g)).toHaveLength(2 * d.ribs)
  expect(sheet.match(/SPAR_REFERENCE/g)).toHaveLength(2 * d.ribs)
  expect(sheet.match(/90\n64\n70\n1\n/g)).toHaveLength(2 * d.ribs)
})

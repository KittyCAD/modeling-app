import type { SolidMesh } from '@src/lib/kcl/scene/solidMeshes'
import { sample } from '@src/lib/laserNesting/example'
import { extract } from '@src/lib/laserNesting/extract'
import {
  area,
  box,
  compensated,
  conflicts,
  type Loop,
  type Profile,
  signed,
  translate,
  valid,
} from '@src/lib/laserNesting/geometry'
import {
  BoxGeometry,
  type BufferGeometry,
  CylinderGeometry,
  ExtrudeGeometry,
  Matrix4,
  Path,
  Shape,
} from 'three'
import { describe, expect, it } from 'vitest'

function mesh(input: BufferGeometry): SolidMesh {
  const g = input.index ? input.toNonIndexed() : input
  g.computeBoundingBox()
  const positions = new Float32Array(g.getAttribute('position').array)
  return {
    label: 'plate',
    key: 'plate',
    min: g.boundingBox?.min.toArray() ?? [0, 0, 0],
    max: g.boundingBox?.max.toArray() ?? [0, 0, 0],
    positions,
  }
}
function plate() {
  const main = new Shape()
  main.moveTo(0, 0).lineTo(96, 0).lineTo(96, 32).lineTo(0, 32).closePath()
  for (const x of [16, 80]) {
    const hole = new Path()
    hole.absarc(x, 16, 6, 0, Math.PI * 2, true)
    main.holes.push(hole)
  }
  return new ExtrudeGeometry(main, {
    depth: 3,
    curveSegments: 32,
    bevelEnabled: false,
  })
}
function ok(result: Profile | Error) {
  expect(result).not.toBeInstanceOf(Error)
  return result as Profile
}
describe('flat profile extraction', () => {
  it('keeps through holes with opposite winding and preserves area after an arbitrary rotation', () => {
    const p = ok(extract(mesh(plate())))
    expect(p.loops.map((l) => Math.sign(signed(l)))).toEqual([1, -1, -1])
    expect(p.width).toBeCloseTo(96, 6)
    expect(p.height).toBeCloseTo(32, 6)
    expect(p.thickness).toBe(3)
    expect(Math.abs(p.area - (96 * 32 - 2 * 36 * Math.PI))).toBeLessThan(0.5)
    for (const tilt of [0.14, 0.57, 1.02, Math.PI / 2, 2.42]) {
      const q = ok(
        extract(
          mesh(
            plate()
              .rotateX(tilt)
              .rotateY(-0.67)
              .rotateZ(-1)
              .translate(112, 51, -8)
          )
        )
      )
      expect(q.thickness).toBeCloseTo(3, 3)
      expect(q.loops.length).toBe(3)
      expect(q.area).toBeCloseTo(p.area, 1)
    }
  })
  it('rejects skewed, tapered, non-planar, disconnected and damaged solids', () => {
    const taper = new CylinderGeometry(15, 14, 2, 32)
    const skew = plate().applyMatrix4(new Matrix4().makeShear(0, 0, 0, 0, 1, 0))
    for (const g of [skew, taper, new BoxGeometry(8, 8, 8)]) {
      expect(extract(mesh(g))).toBeInstanceOf(Error)
    }
    const a = mesh(plate()),
      b = mesh(plate().translate(150, 0, 0))
    expect(
      extract({
        ...a,
        positions: new Float32Array([...a.positions, ...b.positions]),
      })
    ).toBeInstanceOf(Error)
    a.positions[5] = NaN
    expect(extract(a)).toBeInstanceOf(Error)
  })
  it('selects the thin direction on a vertical panel and a ring', () => {
    const plate = ok(extract(mesh(new BoxGeometry(2, 45, 60))))
    expect([plate.thickness, plate.width, plate.height]).toEqual([2, 45, 60])
    const disk = ok(extract(mesh(new CylinderGeometry(20, 20, 2, 96))))
    expect(disk.thickness).toBe(2)
  })
})
describe('contour geometry', () => {
  const outer: Loop = [
    [0, 0],
    [40, 0],
    [40, 40],
    [0, 40],
  ]
  const opening: Loop = [
    [12, 12],
    [12, 28],
    [28, 28],
    [28, 12],
  ]
  const inset: Loop = [
    [15, 15],
    [25, 15],
    [25, 25],
    [15, 25],
  ]
  it('offsets opposite edges by kerf/2, and refuses to invert small features', () => {
    const q = compensated([outer, opening], 0.16)
    expect(q).not.toBeInstanceOf(Error)
    const loops = q as Loop[]
    expect(box(loops).left).toBeCloseTo(-0.08)
    expect(box([loops[1]]).left).toBeCloseTo(12.08)
    expect(area(loops)).toBeCloseTo(40.16 ** 2 - 15.84 ** 2)
    expect(compensated([outer, opening], 17)).toBeInstanceOf(Error)
    for (const p of sample()) {
      expect(compensated(p.loops, 0.18)).not.toBeInstanceOf(Error)
    }
  })
  it('detects overlap, crossing, self-intersection, and material inside a cutout', () => {
    const frame = [outer, opening]
    expect(valid(frame)).toBe(true)
    expect(
      valid([
        [
          [0, 0],
          [4, 4],
          [1, 3],
          [8, 0],
        ],
      ])
    ).toBe(false)
    expect(conflicts(frame, [inset], 3)).toBe(true)
    expect(conflicts(frame, [inset], 3, true)).toBe(false)
    expect(conflicts(frame, [inset], 3.01, true)).toBe(true)
    expect(conflicts([outer], translate([outer], 41.2, 0), 1.2)).toBe(false)
    expect(conflicts([outer], translate([outer], 41, 0), 1.2)).toBe(true)
    expect(
      conflicts(
        [outer],
        [
          [
            [-1, 3],
            [45, 3],
            [45, 4],
            [-1, 4],
          ],
        ],
        0.01
      )
    ).toBe(true)
  })
})

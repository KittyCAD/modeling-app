import type {
  ApiObject,
  ApiSegment,
  ApiConstraint,
  ArcDirection,
} from '@rust/kcl-lib/bindings/FrontendApi'
import { describe, expect, it } from 'vitest'

import {
  getArcPoints,
  getCoincidentCluster,
} from '@src/machines/sketchSolve/constraints/constraintUtils'

function makePointObject(id: number, x: number, y: number): ApiObject {
  return {
    id,
    kind: {
      type: 'Segment',
      segment: {
        type: 'Point',
        position: {
          x: { value: x, units: 'Mm' },
          y: { value: y, units: 'Mm' },
        },
        ctor: null,
        owner: null,
        freedom: 'Fixed',
        constraints: [],
      },
    },
    label: '',
    comments: '',
    artifact_id: '0',
    source: { type: 'Simple', range: [0, 0, 0], node_path: null },
  }
}

function makeArcObject(
  id: number,
  startId: number,
  endId: number,
  centerId: number,
  direction?: ArcDirection
): ApiObject {
  const zero = {
    x: { type: 'Var', value: 0, units: 'Mm' } as const,
    y: { type: 'Var', value: 0, units: 'Mm' } as const,
  }
  return {
    id,
    kind: {
      type: 'Segment',
      segment: {
        type: 'Arc',
        start: startId,
        end: endId,
        center: centerId,
        ctor: {
          type: 'Arc',
          start: zero,
          end: zero,
          center: zero,
        },
        ctor_applicable: false,
        construction: false,
        direction,
      },
    },
    label: '',
    comments: '',
    artifact_id: '0',
    source: { type: 'Simple', range: [0, 0, 0], node_path: null },
  }
}

describe('getArcPoints', () => {
  const start = makePointObject(0, 5, 0)
  const end = makePointObject(1, -5, 0)
  const center = makePointObject(2, 0, 0)

  it('returns declared start and end for a counterclockwise arc', () => {
    const arc = makeArcObject(3, start.id, end.id, center.id)
    const objects = [start, end, center, arc]

    expect(getArcPoints(arc, objects)).toEqual({
      center: [0, 0],
      start: [5, 0],
      end: [-5, 0],
      isCircle: false,
    })
  })

  it('returns start and end in counterclockwise sweep order for a clockwise arc', () => {
    const arc = makeArcObject(3, start.id, end.id, center.id, 'cw')
    const objects = [start, end, center, arc]

    expect(getArcPoints(arc, objects)).toEqual({
      center: [0, 0],
      start: [-5, 0],
      end: [5, 0],
      isCircle: false,
    })
  })
})

function makeRoleSegment(
  id: number,
  type: ApiSegment['type'],
  points: number[]
): ApiObject {
  const position = {
    x: { type: 'Var', value: 0, units: 'Mm' },
    y: { type: 'Var', value: 0, units: 'Mm' },
  } as const
  let segment: ApiSegment
  switch (type) {
    case 'Point':
      return makePointObject(id, 0, 0)
    case 'Line':
      segment = {
        type,
        start: points[0],
        end: points[1],
        construction: false,
        ctor_applicable: true,
        ctor: { type, start: position, end: position },
      }
      break
    case 'Arc':
      return makeArcObject(id, points[0], points[1], points[2], 'cw')
    case 'Circle':
      segment = {
        type,
        start: points[0],
        center: points[1],
        construction: false,
        ctor_applicable: true,
        ctor: { type, start: position, center: position },
      }
      break
    case 'ControlPointSpline':
      segment = {
        type,
        controls: points,
        degree: 2,
        construction: false,
        ctor_applicable: true,
        ctor: { type, points: points.map(() => position) },
      }
      break
  }
  return { ...makePointObject(id, 0, 0), kind: { type: 'Segment', segment } }
}

function constraint(id: number, value: ApiConstraint): ApiObject {
  return {
    ...makePointObject(id, 0, 0),
    kind: { type: 'Constraint', constraint: value },
  }
}

function indexed(...objects: ApiObject[]): ApiObject[] {
  const result: ApiObject[] = []
  for (const object of objects) result[object.id] = object
  return result
}

function actualPatternObjects(): ApiObject[] {
  const rows = [
    [13, 20, 26, 32, 38],
    [16, 23, 29, 35, 41],
  ]
  const objects = indexed(
    makePointObject(2, 0, 0),
    makePointObject(3, 0, 0),
    makeRoleSegment(4, 'Circle', [3, 2]),
    constraint(17, { type: 'Coincident', segments: [12, 14] }),
    constraint(42, { type: 'Pattern', input: rows, guide: 4 })
  )
  for (const row of rows)
    for (const id of row) {
      objects[id - 2] = makePointObject(id - 2, 0, 0)
      objects[id - 1] = makePointObject(id - 1, 0, 0)
      objects[id] = makeRoleSegment(id, 'Line', [id - 2, id - 1])
    }
  return objects
}

describe('pattern coincident clusters', () => {
  it('recognizes the actual copied joint through Pattern42 and original-only Coincident17', () => {
    const objects = actualPatternObjects()
    objects[50] = makePointObject(50, 0, 0)
    expect(getCoincidentCluster(21, objects)).toEqual([21, 19])
    expect(getCoincidentCluster(12, objects)).toEqual([12, 14])
    expect(getCoincidentCluster(27, objects)).toEqual([27, 25])
  })

  it('transports transitive coincidence through an external source point without copying that point', () => {
    const objects = actualPatternObjects()
    objects[17] = constraint(17, { type: 'Coincident', segments: [12, 80] })
    objects[70] = constraint(70, { type: 'Coincident', segments: [80, 14] })
    objects[80] = makePointObject(80, 0, 0)
    expect(getCoincidentCluster(21, objects)).toEqual([21, 19])
    expect(getCoincidentCluster(12, objects)).toEqual([12, 14, 80])
  })

  it('propagates nested pattern joints even when outer metadata precedes the inner group', () => {
    const objects = actualPatternObjects()
    objects[5] = constraint(5, {
      type: 'Pattern',
      input: [
        [20, 60],
        [23, 63],
      ],
      guide: 4,
    })
    for (const id of [60, 63]) {
      objects[id - 2] = makePointObject(id - 2, 0, 0)
      objects[id - 1] = makePointObject(id - 1, 0, 0)
      objects[id] = makeRoleSegment(id, 'Line', [id - 2, id - 1])
    }
    expect(getCoincidentCluster(61, objects)).toEqual([61, 59])
  })

  it.each(['Point', 'Line', 'Arc', 'Circle', 'ControlPointSpline'] as const)(
    'maps declared %s roles without merging touching points, guides, sources, or other instances',
    (type) => {
      const count =
        type === 'Point' ? 1 : type === 'Line' || type === 'Circle' ? 2 : 3
      const roles = (start: number, member: number) =>
        type === 'Point'
          ? [member]
          : Array.from({ length: count }, (_, index) => start + index)
      const originals = roles(10, 100),
        copies = roles(20, 110),
        others = roles(30, 120)
      const points = [
        ...originals,
        ...copies,
        ...others,
        5,
        15,
        25,
        99,
        191,
        192,
      ].map((id) => makePointObject(id, 0, 0))
      const objects = indexed(
        ...points,
        makeRoleSegment(100, type, originals),
        makeRoleSegment(110, type, copies),
        makeRoleSegment(120, type, others),
        makeRoleSegment(190, 'Line', [191, 192]),
        constraint(150, {
          type: 'Coincident',
          segments: [originals.at(-1)!, 5],
        }),
        constraint(160, {
          type: 'Pattern',
          input: [
            [100, 110, 120],
            [5, 15, 25],
          ],
          guide: 190,
        })
      )
      expect(getCoincidentCluster(15, objects).sort((a, b) => a - b)).toEqual(
        [15, copies.at(-1)!].sort((a, b) => a - b)
      )
    }
  )

  it.each(['role count', 'missing point', 'different kind'] as const)(
    'skips invalid %s mappings',
    (invalid) => {
      const objects = indexed(
        ...[10, 11, 12, 20, 21, 22, 5, 15]
          .filter((id) => invalid !== 'missing point' || id !== 22)
          .map((id) => makePointObject(id, 0, 0)),
        makeRoleSegment(100, 'Arc', [10, 11, 12]),
        makeRoleSegment(110, 'ControlPointSpline', [20, 21, 22]),
        constraint(150, { type: 'Coincident', segments: [12, 5] }),
        constraint(160, {
          type: 'Pattern',
          input: [
            [100, 110],
            [5, 15],
          ],
          guide: 190,
        })
      )
      if (invalid !== 'different kind')
        objects[100] = makeRoleSegment(100, 'ControlPointSpline', [10, 11, 12])
      if (invalid === 'role count')
        objects[110] = makeRoleSegment(110, 'ControlPointSpline', [20, 21])
      expect(getCoincidentCluster(15, objects)).toEqual([15])
    }
  )
})

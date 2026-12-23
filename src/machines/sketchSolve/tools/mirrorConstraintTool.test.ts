import type { ApiObject, ApiSegment } from '@rust/kcl-lib/bindings/FrontendApi'
import { describe, expect, it } from 'vitest'
import { canBreakMirrorSelection } from '@src/machines/sketchSolve/constraints/constraintUtils'
import {
  findSegmentsForInvisibleConstraint,
  getInvisibleConstraintSegmentHoverColor,
  isInvisibleConstraintObject,
} from '@src/machines/sketchSolve/constraints/invisibleConstraintSpriteUtils'
import {
  getConstraintToolPreparedApply,
  normalizeConstraintToolSelection,
  resolveConstraintToolClickAction,
  resolveConstraintToolSelectionAction,
} from '@src/machines/sketchSolve/tools/constraintToolHelpers'

function segment(id: number, value: ApiSegment): ApiObject {
  return {
    id,
    kind: { type: 'Segment', segment: value },
    label: '',
    comments: '',
    artifact_id: '0',
    source: { type: 'Simple', range: [0, 0, 0], node_path: null },
  }
}

function point(id: number, owner: number | null = null): ApiObject {
  return segment(id, {
    type: 'Point',
    position: {
      x: { value: 0, units: 'Mm' },
      y: { value: 0, units: 'Mm' },
    },
    ctor: null,
    owner,
    freedom: 'Free',
    constraints: [],
  })
}

function line(id: number): ApiObject {
  return segment(id, {
    type: 'Line',
    start: 1,
    end: 2,
    ctor: {
      type: 'Line',
      start: {
        x: { type: 'Var', value: 0, units: 'Mm' },
        y: { type: 'Var', value: 0, units: 'Mm' },
      },
      end: {
        x: { type: 'Var', value: 1, units: 'Mm' },
        y: { type: 'Var', value: 1, units: 'Mm' },
      },
    },
    ctor_applicable: false,
    construction: false,
  })
}

function objectsArray(...objects: ApiObject[]): ApiObject[] {
  const result: ApiObject[] = []
  for (const object of objects) result[object.id] = object
  return result
}

describe('mirror constraint selection', () => {
  const objects = objectsArray(
    point(1, 10),
    point(2, 10),
    line(10),
    line(11),
    line(12)
  )

  it('keeps a preselected set until an explicit axis click', () => {
    expect(
      getConstraintToolPreparedApply('mirrorConstraintTool', [10, 11], objects)
    ).toBeNull()
    const selection = resolveConstraintToolSelectionAction(
      'mirrorConstraintTool',
      [],
      [10, 11],
      objects
    )
    expect(selection.type).toBe('select')
    const action = resolveConstraintToolClickAction(
      'mirrorConstraintTool',
      [10, 11],
      12,
      objects
    )
    expect(action.type).toBe('apply')
    if (action.type === 'apply') {
      expect(action.apply.mirror).toEqual({ segments: [10, 11], axis: 12 })
    }
  })

  it('uses modifier clicks and area selections to add sources without applying', () => {
    const action = resolveConstraintToolClickAction(
      'mirrorConstraintTool',
      [10],
      11,
      objects,
      true
    )
    expect(action.type).toBe('select')
    if (action.type === 'select')
      expect(action.nextSelectionIds).toEqual([10, 11])
    expect(
      resolveConstraintToolSelectionAction(
        'mirrorConstraintTool',
        [10],
        [11, 12],
        objects
      ).type
    ).toBe('select')
  })

  it('does not duplicate owned points when their element is selected', () => {
    expect(
      normalizeConstraintToolSelection(
        'mirrorConstraintTool',
        [1, 2, 10, 10],
        objects
      ).selectionIds
    ).toEqual([10])
    const action = resolveConstraintToolSelectionAction(
      'mirrorConstraintTool',
      [1],
      [1, 2, 10],
      objects
    )
    expect(action.type).toBe('select')
    if (action.type === 'select') expect(action.nextSelectionIds).toEqual([10])
  })

  it('does not use a source or a point as the axis', () => {
    expect(
      resolveConstraintToolClickAction(
        'mirrorConstraintTool',
        [10],
        10,
        objects
      ).type
    ).not.toBe('apply')
    expect(
      resolveConstraintToolClickAction('mirrorConstraintTool', [10], 1, objects)
        .type
    ).not.toBe('apply')
  })

  it('accepts a spline as a whole source and omits its selected control points', () => {
    const spline = segment(13, {
      type: 'ControlPointSpline',
      controls: [3, 4],
      degree: 1,
      ctor: { type: 'ControlPointSpline', points: [] },
      ctor_applicable: false,
      construction: false,
    })
    const splineObjects = objectsArray(
      ...objects.filter(Boolean),
      point(3, 13),
      point(4, 13),
      spline
    )
    const selection = normalizeConstraintToolSelection(
      'mirrorConstraintTool',
      [13, 3, 4],
      splineObjects
    )
    expect(selection.selectionIds).toEqual([13])
    const action = resolveConstraintToolClickAction(
      'mirrorConstraintTool',
      selection.selectionIds,
      12,
      splineObjects
    )
    expect(action.type).toBe('apply')
    if (action.type === 'apply')
      expect(action.apply.mirror).toEqual({ segments: [13], axis: 12 })
  })
})

it('highlights all mirror mates and gives the axis a distinct hover role', () => {
  const mirror: ApiObject = {
    ...point(20),
    kind: {
      type: 'Constraint',
      constraint: {
        type: 'Mirror',
        input: [
          [10, 11],
          [1, 2],
        ],
        axis: 12,
      },
    },
  }
  const objects = objectsArray(
    point(1),
    point(2),
    line(10),
    line(11),
    line(12),
    mirror
  )
  expect(isInvisibleConstraintObject(mirror)).toBe(true)
  if (!isInvisibleConstraintObject(mirror)) return
  expect(findSegmentsForInvisibleConstraint(mirror, objects)).toEqual([
    10, 11, 1, 2, 12,
  ])
  expect(getInvisibleConstraintSegmentHoverColor(12, mirror)).toBeDefined()
  expect(getInvisibleConstraintSegmentHoverColor(10, mirror)).toBeUndefined()
  expect(canBreakMirrorSelection([20], objects)).toBe(true)
  expect(canBreakMirrorSelection([], objects)).toBe(false)
  expect(canBreakMirrorSelection([20, 10], objects)).toBe(false)
})

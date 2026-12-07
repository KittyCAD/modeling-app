import type { ApiObject, ApiSegment } from '@rust/kcl-lib/bindings/FrontendApi'
import {
  canBreakPatternSelection,
  getSelectedPattern,
} from '@src/machines/sketchSolve/constraints/constraintUtils'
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
import { describe, expect, it } from 'vitest'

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
    position: { x: { value: id, units: 'Mm' }, y: { value: 0, units: 'Mm' } },
    ctor: null,
    owner,
    freedom: 'Free',
    constraints: [],
  })
}

const ctorPoint = {
  x: { type: 'Var', value: 0, units: 'Mm' },
  y: { type: 'Var', value: 0, units: 'Mm' },
} as const
function guide(
  id: number,
  type: 'Line' | 'Arc' | 'Circle',
  owner?: number
): ApiObject {
  const shared = { start: 4, construction: true, ctor_applicable: false }
  if (type === 'Line')
    return segment(id, {
      ...shared,
      type,
      owner,
      end: 5,
      ctor: { type, start: ctorPoint, end: ctorPoint },
    })
  if (type === 'Arc')
    return segment(id, {
      ...shared,
      type,
      end: 5,
      center: 6,
      ctor: { type, start: ctorPoint, end: ctorPoint, center: ctorPoint },
    })
  return segment(id, {
    ...shared,
    type,
    center: 6,
    ctor: { type, start: ctorPoint, center: ctorPoint },
  })
}

function indexed(...objects: ApiObject[]): ApiObject[] {
  const result: ApiObject[] = []
  for (const object of objects) result[object.id] = object
  return result
}

describe('guide pattern selection', () => {
  const objects = indexed(
    point(1, 10),
    point(2),
    point(4),
    point(5),
    point(6),
    point(7, 12),
    guide(10, 'Line'),
    guide(12, 'Line'),
    guide(13, 'Arc'),
    guide(14, 'Circle'),
    guide(15, 'Line', 16)
  )

  it.each([12, 13, 14])(
    'creates one counted request when separate guide %s is clicked',
    (guide) => {
      expect(
        getConstraintToolPreparedApply('patternTool', [10, 2], objects)
      ).toBeNull()
      const action = resolveConstraintToolClickAction(
        'patternTool',
        [10, 2],
        guide,
        objects,
        false,
        5
      )
      expect(action.type).toBe('apply')
      if (action.type === 'apply')
        expect(action.apply.pattern).toEqual({
          segments: [10, 2],
          guide,
          count: 5,
        })
    }
  )

  it('uses Ctrl clicks and area selections to accumulate sources without applying', () => {
    const click = resolveConstraintToolClickAction(
      'patternTool',
      [10],
      12,
      objects,
      true,
      5
    )
    expect(click.type).toBe('select')
    if (click.type === 'select')
      expect(click.nextSelectionIds).toEqual([10, 12])
    const area = resolveConstraintToolSelectionAction(
      'patternTool',
      [10],
      [2, 13],
      objects
    )
    expect(area.type).toBe('select')
    if (area.type === 'select')
      expect(area.nextSelectionIds).toEqual([10, 2, 13])
    expect(
      normalizeConstraintToolSelection('patternTool', [1, 10, 10], objects)
        .selectionIds
    ).toEqual([10])
  })

  it.each([0, 1, 101, 2.5, Number.NaN])(
    'preserves sources when count %s cannot be applied',
    (count) => {
      const action = resolveConstraintToolClickAction(
        'patternTool',
        [10],
        12,
        objects,
        false,
        count
      )
      expect(action.type).toBe('select')
      if (action.type === 'select')
        expect(action.nextSelectionIds).toEqual([10])
    }
  )

  it('requires a separate guide and accepts both count boundaries', () => {
    expect(
      resolveConstraintToolClickAction('patternTool', [], 12, objects).type
    ).not.toBe('apply')
    expect(
      resolveConstraintToolClickAction('patternTool', [10], 10, objects).type
    ).not.toBe('apply')
    expect(
      resolveConstraintToolClickAction('patternTool', [10], 2, objects).type
    ).not.toBe('apply')
    for (const count of [2, 100])
      expect(
        resolveConstraintToolClickAction(
          'patternTool',
          [10],
          12,
          objects,
          false,
          count
        ).type
      ).toBe('apply')
  })

  it('rejects an owned control edge or a guide that owns a selected source endpoint', () => {
    for (const [source, guide] of [
      [10, 15],
      [7, 12],
    ]) {
      const action = resolveConstraintToolClickAction(
        'patternTool',
        [source],
        guide,
        objects,
        false,
        3
      )
      expect(action.type).toBe('select')
      if (action.type === 'select')
        expect(action.nextSelectionIds).toEqual([source])
    }
  })

  it('selects the first object and uses Ctrl clicks to add sources like Mirror', () => {
    const first = resolveConstraintToolClickAction(
      'patternTool',
      [],
      10,
      objects
    )
    expect(first.type).toBe('select')
    const second = resolveConstraintToolClickAction(
      'patternTool',
      [10],
      12,
      objects,
      true
    )
    expect(second.type).toBe('select')
    if (second.type === 'select')
      expect(second.nextSelectionIds).toEqual([10, 12])
  })

  it.each([null, 2, 10, 15])(
    'keeps the chosen sources when guide click %s is not a separate valid guide',
    (clicked) => {
      const result = resolveConstraintToolClickAction(
        'patternTool',
        [10],
        clicked,
        objects,
        false,
        3
      )
      expect(result.type).toBe('select')
      expect(result.nextSelectionIds).toEqual([10])
    }
  )

  it('highlights every instance and guide, and offers Break only for groups', () => {
    const group: ApiObject = {
      ...point(20),
      kind: {
        type: 'Constraint',
        constraint: { type: 'Pattern', input: [[10, 12]], guide: 14 },
      },
    }
    const mate: ApiObject = {
      ...point(21),
      kind: {
        type: 'Constraint',
        constraint: {
          type: 'PatternMate',
          input: [10, 12],
          guide: 14,
          fraction: [1, 2],
        },
      },
    }
    const all = indexed(...objects.filter(Boolean), group, mate)
    expect(isInvisibleConstraintObject(group)).toBe(true)
    if (!isInvisibleConstraintObject(group))
      throw new Error('Expected a pattern badge')
    expect(findSegmentsForInvisibleConstraint(group, all)).toEqual([10, 12, 14])
    expect(getInvisibleConstraintSegmentHoverColor(14, group)).toBeDefined()
    expect(getInvisibleConstraintSegmentHoverColor(10, group)).toBeUndefined()
    expect(canBreakPatternSelection([20], all)).toBe(true)
    expect(canBreakPatternSelection([20, 10], all)).toBe(false)
    expect(canBreakPatternSelection([21], all)).toBe(false)
    expect(canBreakPatternSelection([], all)).toBe(false)
    expect(getSelectedPattern([20], all)).toEqual({ id: 20, count: 2 })
    expect(getSelectedPattern([20, 10], all)).toBeUndefined()
    expect(getSelectedPattern([21], all)).toBeUndefined()
    expect(getSelectedPattern(['origin'], all)).toBeUndefined()
    expect(isInvisibleConstraintObject(mate)).toBe(true)
    if (!isInvisibleConstraintObject(mate))
      throw new Error('Expected a retained mate badge')
    expect(findSegmentsForInvisibleConstraint(mate, all)).toEqual([10, 12, 14])
  })
})

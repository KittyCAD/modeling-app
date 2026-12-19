import { describe, expect, it, vi } from 'vitest'

import type { ApiObject, Freedom } from '@rust/kcl-lib/bindings/FrontendApi'
import { SKETCH_SELECTION_COLOR } from '@src/lib/constants'
import { Themes } from '@src/lib/theme'
import {
  DARK_CONSTRAINED_COLOR,
  LIGHT_CONSTRAINED_COLOR,
  deriveSegmentFreedom,
  getPointSegmentScale,
  getSegmentColor,
  getSegmentLineWidth,
} from '@src/machines/sketchSolve/segmentsUtils'

// Helper to create a point object
function createPointObject(id: number, freedom: Freedom): ApiObject {
  return {
    id,
    kind: {
      type: 'Segment',
      segment: {
        type: 'Point',
        position: {
          x: { value: 0, units: 'Mm' },
          y: { value: 0, units: 'Mm' },
        },
        ctor: null,
        owner: null,
        freedom,
        constraints: [],
      },
    },
    label: '',
    comments: '',
    artifact_id: '0',
    source: { type: 'Simple', range: [0, 0, 0], node_path: null },
  }
}

// Helper to create a line segment object
function createLineSegmentObject(
  id: number,
  startId: number,
  endId: number
): ApiObject {
  return {
    id,
    kind: {
      type: 'Segment',
      segment: {
        type: 'Line',
        start: startId,
        end: endId,
        ctor: {
          type: 'Line',
          start: {
            x: { type: 'Var', value: 0, units: 'Mm' },
            y: { type: 'Var', value: 0, units: 'Mm' },
          },
          end: {
            x: { type: 'Var', value: 0, units: 'Mm' },
            y: { type: 'Var', value: 0, units: 'Mm' },
          },
        },
        ctor_applicable: false,
        construction: false,
      },
    },
    label: '',
    comments: '',
    artifact_id: '0',
    source: { type: 'Simple', range: [0, 0, 0], node_path: null },
  }
}

// Helper to create an arc segment object
function createArcSegmentObject(
  id: number,
  startId: number,
  endId: number,
  centerId: number
): ApiObject {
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
          start: {
            x: { type: 'Var', value: 0, units: 'Mm' },
            y: { type: 'Var', value: 0, units: 'Mm' },
          },
          end: {
            x: { type: 'Var', value: 0, units: 'Mm' },
            y: { type: 'Var', value: 0, units: 'Mm' },
          },
          center: {
            x: { type: 'Var', value: 0, units: 'Mm' },
            y: { type: 'Var', value: 0, units: 'Mm' },
          },
        },
        ctor_applicable: false,
        construction: false,
      },
    },
    label: '',
    comments: '',
    artifact_id: '0',
    source: { type: 'Simple', range: [0, 0, 0], node_path: null },
  }
}

// Helper to create a circle segment object
function createCircleSegmentObject(id: number, startId: number): ApiObject {
  return {
    id,
    kind: {
      type: 'Segment',
      segment: {
        type: 'Circle',
        start: startId,
        center: startId,
        ctor: {
          type: 'Circle',
          start: {
            x: { type: 'Var', value: 10, units: 'Mm' },
            y: { type: 'Var', value: 0, units: 'Mm' },
          },
          center: {
            x: { type: 'Var', value: 0, units: 'Mm' },
            y: { type: 'Var', value: 0, units: 'Mm' },
          },
        },
        ctor_applicable: false,
        construction: false,
      },
    },
    label: '',
    comments: '',
    artifact_id: '0',
    source: { type: 'Simple', range: [0, 0, 0], node_path: null },
  }
}

function createControlPointSplineSegmentObject(
  id: number,
  controlIds: number[]
): ApiObject {
  return {
    id,
    kind: {
      type: 'Segment',
      segment: {
        type: 'ControlPointSpline',
        controls: controlIds,
        degree: Math.min(3, Math.max(1, controlIds.length - 1)),
        ctor: {
          type: 'ControlPointSpline',
          points: controlIds.map(() => ({
            x: { type: 'Var', value: 0, units: 'Mm' },
            y: { type: 'Var', value: 0, units: 'Mm' },
          })),
          construction: false,
        },
        ctor_applicable: false,
        construction: false,
      },
    },
    label: '',
    comments: '',
    artifact_id: '0',
    source: { type: 'Simple', range: [0, 0, 0], node_path: null },
  }
}

describe('deriveSegmentFreedom', () => {
  it('should return null for non-segment objects', () => {
    const nonSegment: ApiObject = {
      id: 1,
      kind: {
        type: 'Sketch',
        args: { on: { default: 'xy' } },
        plane: 0,
        segments: [],
        constraints: [],
      },
      label: '',
      comments: '',
      artifact_id: '0',
      source: { type: 'Simple', range: [0, 0, 0], node_path: null },
    }

    expect(deriveSegmentFreedom(nonSegment, [])).toBeNull()
  })

  it('should return freedom directly for Point segments', () => {
    const point = createPointObject(1, 'Fixed')
    expect(deriveSegmentFreedom(point, [])).toBe('Fixed')

    const freePoint = createPointObject(2, 'Free')
    expect(deriveSegmentFreedom(freePoint, [])).toBe('Free')

    const conflictPoint = createPointObject(3, 'Conflict')
    expect(deriveSegmentFreedom(conflictPoint, [])).toBe('Conflict')
  })

  it('should return null for Point segments with null freedom', () => {
    const point: ApiObject = {
      id: 1,
      kind: {
        type: 'Segment',
        segment: {
          type: 'Point',
          position: {
            x: { value: 0, units: 'Mm' },
            y: { value: 0, units: 'Mm' },
          },
          ctor: null,
          owner: null,
          freedom: null as any,
          constraints: [],
        },
      },
      label: '',
      comments: '',
      artifact_id: '0',
      source: { type: 'Simple', range: [0, 0, 0], node_path: null },
    }
    expect(deriveSegmentFreedom(point, [])).toBeNull()
  })

  describe('Line segments', () => {
    it('skips searches for indexed points and still resolves reordered points by ID', () => {
      const start = createPointObject(0, 'Fixed')
      const end = createPointObject(1, 'Free')
      const other = createPointObject(2, 'Conflict')
      const line = createLineSegmentObject(3, 0, 1)
      const objects = [start, end, other, line]
      const find = vi.spyOn(objects, 'find')

      expect(deriveSegmentFreedom(line, objects)).toBe('Free')
      expect(find).not.toHaveBeenCalled()
      expect(deriveSegmentFreedom(line, [other, start, end, line])).toBe('Free')
    })

    it('resolves indexed and misplaced points across holes in a sparse array', () => {
      const objects: ApiObject[] = []
      objects[2] = createPointObject(2, 'Fixed')
      objects[4] = createPointObject(5, 'Conflict')
      objects[5] = createPointObject(4, 'Free')

      expect(
        deriveSegmentFreedom(createLineSegmentObject(6, 2, 4), objects)
      ).toBe('Free')
      expect(
        deriveSegmentFreedom(createLineSegmentObject(7, 2, 3), objects)
      ).toBe('Fixed')
    })

    it('should return Fixed when both points are Fixed', () => {
      const startPoint = createPointObject(1, 'Fixed')
      const endPoint = createPointObject(2, 'Fixed')
      const line = createLineSegmentObject(3, 1, 2)
      const objects = [startPoint, endPoint, line]

      expect(deriveSegmentFreedom(line, objects)).toBe('Fixed')
    })

    it('should return Free when one point is Free', () => {
      const startPoint = createPointObject(1, 'Fixed')
      const endPoint = createPointObject(2, 'Free')
      const line = createLineSegmentObject(3, 1, 2)
      const objects = [startPoint, endPoint, line]

      expect(deriveSegmentFreedom(line, objects)).toBe('Free')
    })

    it('should return Conflict when one point is Conflict', () => {
      const startPoint = createPointObject(1, 'Fixed')
      const endPoint = createPointObject(2, 'Conflict')
      const line = createLineSegmentObject(3, 1, 2)
      const objects = [startPoint, endPoint, line]

      expect(deriveSegmentFreedom(line, objects)).toBe('Conflict')
    })

    it('should return Conflict when both points are Conflict', () => {
      const startPoint = createPointObject(1, 'Conflict')
      const endPoint = createPointObject(2, 'Conflict')
      const line = createLineSegmentObject(3, 1, 2)
      const objects = [startPoint, endPoint, line]

      expect(deriveSegmentFreedom(line, objects)).toBe('Conflict')
    })

    it('should return Conflict when one point is Conflict and one is Free', () => {
      const startPoint = createPointObject(1, 'Conflict')
      const endPoint = createPointObject(2, 'Free')
      const line = createLineSegmentObject(3, 1, 2)
      const objects = [startPoint, endPoint, line]

      expect(deriveSegmentFreedom(line, objects)).toBe('Conflict')
    })

    it('should return null when points are missing', () => {
      const line = createLineSegmentObject(3, 1, 2)
      const objects = [line] // No point objects

      expect(deriveSegmentFreedom(line, objects)).toBeNull()
    })

    it('should filter out null freedoms and use valid ones', () => {
      const startPoint: ApiObject = {
        id: 1,
        kind: {
          type: 'Segment',
          segment: {
            type: 'Point',
            position: {
              x: { value: 0, units: 'Mm' },
              y: { value: 0, units: 'Mm' },
            },
            ctor: null,
            owner: null,
            freedom: null as any,
            constraints: [],
          },
        },
        label: '',
        comments: '',
        artifact_id: '0',
        source: { type: 'Simple', range: [0, 0, 0], node_path: null },
      }
      const endPoint = createPointObject(2, 'Fixed')
      const line = createLineSegmentObject(3, 1, 2)
      const objects = [startPoint, endPoint, line]

      // When one point has null freedom, it's filtered out and only the valid one is used
      expect(deriveSegmentFreedom(line, objects)).toBe('Fixed')
    })

    it('should return null when all points have null freedom', () => {
      const startPoint: ApiObject = {
        id: 1,
        kind: {
          type: 'Segment',
          segment: {
            type: 'Point',
            position: {
              x: { value: 0, units: 'Mm' },
              y: { value: 0, units: 'Mm' },
            },
            ctor: null,
            owner: null,
            freedom: null as any,
            constraints: [],
          },
        },
        label: '',
        comments: '',
        artifact_id: '0',
        source: { type: 'Simple', range: [0, 0, 0], node_path: null },
      }
      const endPoint: ApiObject = {
        id: 2,
        kind: {
          type: 'Segment',
          segment: {
            type: 'Point',
            position: {
              x: { value: 0, units: 'Mm' },
              y: { value: 0, units: 'Mm' },
            },
            ctor: null,
            owner: null,
            freedom: null as any,
            constraints: [],
          },
        },
        label: '',
        comments: '',
        artifact_id: '0',
        source: { type: 'Simple', range: [0, 0, 0], node_path: null },
      }
      const line = createLineSegmentObject(3, 1, 2)
      const objects = [startPoint, endPoint, line]

      expect(deriveSegmentFreedom(line, objects)).toBeNull()
    })
  })

  describe('Arc segments', () => {
    it('should return Fixed when all three points are Fixed', () => {
      const startPoint = createPointObject(1, 'Fixed')
      const endPoint = createPointObject(2, 'Fixed')
      const centerPoint = createPointObject(3, 'Fixed')
      const arc = createArcSegmentObject(4, 1, 2, 3)
      const objects = [startPoint, endPoint, centerPoint, arc]

      expect(deriveSegmentFreedom(arc, objects)).toBe('Fixed')
    })

    it('should return Free when one point is Free', () => {
      const startPoint = createPointObject(1, 'Fixed')
      const endPoint = createPointObject(2, 'Fixed')
      const centerPoint = createPointObject(3, 'Free')
      const arc = createArcSegmentObject(4, 1, 2, 3)
      const objects = [startPoint, endPoint, centerPoint, arc]

      expect(deriveSegmentFreedom(arc, objects)).toBe('Free')
    })

    it('should return Conflict when one point is Conflict', () => {
      const startPoint = createPointObject(1, 'Fixed')
      const endPoint = createPointObject(2, 'Fixed')
      const centerPoint = createPointObject(3, 'Conflict')
      const arc = createArcSegmentObject(4, 1, 2, 3)
      const objects = [startPoint, endPoint, centerPoint, arc]

      expect(deriveSegmentFreedom(arc, objects)).toBe('Conflict')
    })

    it('should return Conflict when multiple points have different freedoms', () => {
      const startPoint = createPointObject(1, 'Conflict')
      const endPoint = createPointObject(2, 'Free')
      const centerPoint = createPointObject(3, 'Fixed')
      const arc = createArcSegmentObject(4, 1, 2, 3)
      const objects = [startPoint, endPoint, centerPoint, arc]

      expect(deriveSegmentFreedom(arc, objects)).toBe('Conflict')
    })

    it('should use available points when some are missing', () => {
      const startPoint = createPointObject(1, 'Fixed')
      const arc = createArcSegmentObject(4, 1, 2, 3)
      const objects = [startPoint, arc] // Missing end and center

      // When only one point is available, it uses that point's freedom
      expect(deriveSegmentFreedom(arc, objects)).toBe('Fixed')
    })

    it('should return null when all points are missing', () => {
      const arc = createArcSegmentObject(4, 1, 2, 3)
      const objects = [arc] // No point objects

      expect(deriveSegmentFreedom(arc, objects)).toBeNull()
    })
  })

  describe('Circle segments', () => {
    it('should return Fixed when the start point is Fixed', () => {
      const startPoint = createPointObject(2, 'Fixed')
      const circle = createCircleSegmentObject(3, 2)
      const objects = [startPoint, circle]

      expect(deriveSegmentFreedom(circle, objects)).toBe('Fixed')
    })

    it('should return Free when the start point is Free', () => {
      const startPoint = createPointObject(2, 'Free')
      const circle = createCircleSegmentObject(3, 2)
      const objects = [startPoint, circle]

      expect(deriveSegmentFreedom(circle, objects)).toBe('Free')
    })

    it('should return Conflict when the start point is Conflict', () => {
      const startPoint = createPointObject(2, 'Conflict')
      const circle = createCircleSegmentObject(3, 2)
      const objects = [startPoint, circle]

      expect(deriveSegmentFreedom(circle, objects)).toBe('Conflict')
    })
  })

  describe('ControlPointSpline segments', () => {
    it('should return Fixed when all control points are Fixed', () => {
      const p1 = createPointObject(1, 'Fixed')
      const p2 = createPointObject(2, 'Fixed')
      const p3 = createPointObject(3, 'Fixed')
      const spline = createControlPointSplineSegmentObject(4, [1, 2, 3])
      const objects = [p1, p2, p3, spline]

      expect(deriveSegmentFreedom(spline, objects)).toBe('Fixed')
    })

    it('should return Free when any control point is Free', () => {
      const p1 = createPointObject(1, 'Fixed')
      const p2 = createPointObject(2, 'Free')
      const p3 = createPointObject(3, 'Fixed')
      const spline = createControlPointSplineSegmentObject(4, [1, 2, 3])
      const objects = [p1, p2, p3, spline]

      expect(deriveSegmentFreedom(spline, objects)).toBe('Free')
    })
  })
})

describe('getSegmentColor', () => {
  const UNCONSTRAINED_COLOR = parseInt('#3c73ff'.replace('#', ''), 16) // Brand blue
  const CONFLICT_COLOR = 0xff5e5b // Coral red
  const DRAFT_COLOR = 0x888888 // Grey
  const DARK_THEME = Themes.Dark

  it('should return draft color when mode is draft (highest priority)', () => {
    const color = getSegmentColor({
      isDraft: true,
      isHovered: true,
      isSelected: true,
      freedom: 'Conflict',
      theme: DARK_THEME,
    })

    expect(color).toBe(DRAFT_COLOR)
  })

  it('should return hover color when isHovered is true (priority 2)', () => {
    const color = getSegmentColor({
      isDraft: false,
      isHovered: true,
      isSelected: true,
      freedom: 'Conflict',
      theme: DARK_THEME,
    })

    // Hover color is calculated from SKETCH_SELECTION_RGB at 70% brightness
    // We can't easily test the exact value without importing SKETCH_SELECTION_RGB,
    // but we can verify it's not any of the other colors
    expect(color).not.toBe(DRAFT_COLOR)
    expect(color).not.toBe(SKETCH_SELECTION_COLOR)
    expect(color).not.toBe(CONFLICT_COLOR)
    expect(color).not.toBe(DARK_CONSTRAINED_COLOR)
    expect(color).not.toBe(UNCONSTRAINED_COLOR)
  })

  it('should allow overriding the hover color for special segment roles', () => {
    const color = getSegmentColor({
      isDraft: false,
      isHovered: true,
      hoverColor: 0xff8c2a,
      isSelected: true,
      freedom: 'Conflict',
      theme: DARK_THEME,
    })

    expect(color).toBe(0xff8c2a)
  })

  it('should increase point scale for secondary hover highlighting', () => {
    expect(
      getPointSegmentScale({
        isHovered: true,
        isSecondaryHovered: false,
      })
    ).toBe(1.5)
    expect(
      getPointSegmentScale({
        isHovered: true,
        isSecondaryHovered: true,
      })
    ).toBe(2)
  })

  it('should increase line width for secondary hover highlighting', () => {
    const defaultWidth = getSegmentLineWidth({
      isHovered: true,
      isSecondaryHovered: false,
    })
    const secondaryWidth = getSegmentLineWidth({
      isHovered: true,
      isSecondaryHovered: true,
    })

    expect(secondaryWidth).toBeGreaterThan(defaultWidth)
  })

  it('should return selection color when isSelected is true (priority 3)', () => {
    const color = getSegmentColor({
      isDraft: false,
      isHovered: false,
      isSelected: true,
      freedom: 'Conflict',
      theme: DARK_THEME,
    })

    expect(color).toBe(SKETCH_SELECTION_COLOR)
  })

  it('should return conflict color when freedom is Conflict (priority 4)', () => {
    const color = getSegmentColor({
      isDraft: false,
      isHovered: false,
      isSelected: false,
      freedom: 'Conflict',
      theme: DARK_THEME,
    })

    expect(color).toBe(CONFLICT_COLOR)
  })

  it('should return conflict color when the solver has outcome errors', () => {
    const color = getSegmentColor({
      isDraft: false,
      isHovered: false,
      isSelected: false,
      hasSolveErrors: true,
      freedom: 'Fixed',
      theme: DARK_THEME,
    })

    expect(color).toBe(CONFLICT_COLOR)
  })

  it('should return unconstrained color when freedom is Free (priority 5)', () => {
    const color = getSegmentColor({
      isDraft: false,
      isHovered: false,
      isSelected: false,
      freedom: 'Free',
      theme: DARK_THEME,
    })

    expect(color).toBe(UNCONSTRAINED_COLOR)
  })

  it('should return constrained color when freedom is Fixed (priority 6)', () => {
    const color = getSegmentColor({
      isDraft: false,
      isHovered: false,
      isSelected: false,
      freedom: 'Fixed',
      theme: DARK_THEME,
    })

    expect(color).toBe(DARK_CONSTRAINED_COLOR)
  })

  it('should return constrained color for light sketch theme', () => {
    const color = getSegmentColor({
      isDraft: false,
      isHovered: false,
      isSelected: false,
      freedom: 'Fixed',
      theme: Themes.Light,
    })

    expect(color).toBe(LIGHT_CONSTRAINED_COLOR)
  })

  it('should return unconstrained color when freedom is null (default)', () => {
    const color = getSegmentColor({
      isDraft: false,
      isHovered: false,
      isSelected: false,
      freedom: null,
      theme: DARK_THEME,
    })

    expect(color).toBe(UNCONSTRAINED_COLOR)
  })

  it('should return unconstrained color when freedom is undefined (default)', () => {
    const color = getSegmentColor({
      isDraft: false,
      isHovered: false,
      isSelected: false,
      theme: DARK_THEME,
    })

    expect(color).toBe(UNCONSTRAINED_COLOR)
  })

  it('should prioritize draft over all other states', () => {
    const color1 = getSegmentColor({
      isDraft: true,
      isHovered: true,
      isSelected: false,
      freedom: 'Fixed',
      theme: DARK_THEME,
    })

    const color2 = getSegmentColor({
      isDraft: true,
      isHovered: false,
      isSelected: true,
      freedom: 'Conflict',
      theme: DARK_THEME,
    })

    expect(color1).toBe(DRAFT_COLOR)
    expect(color2).toBe(DRAFT_COLOR)
  })

  it('should prioritize hover over selection and freedom', () => {
    const hoverColor = getSegmentColor({
      isDraft: false,
      isHovered: true,
      isSelected: true,
      freedom: 'Fixed',
      theme: DARK_THEME,
    })

    const selectionColor = getSegmentColor({
      isDraft: false,
      isHovered: false,
      isSelected: true,
      freedom: 'Fixed',
      theme: DARK_THEME,
    })

    expect(hoverColor).not.toBe(selectionColor)
    expect(hoverColor).not.toBe(DARK_CONSTRAINED_COLOR)
  })

  it('should prioritize selection over freedom', () => {
    const selectedColor = getSegmentColor({
      isDraft: false,
      isHovered: false,
      isSelected: true,
      freedom: 'Free',
      theme: DARK_THEME,
    })

    const unselectedColor = getSegmentColor({
      isDraft: false,
      isHovered: false,
      isSelected: false,
      freedom: 'Free',
      theme: DARK_THEME,
    })

    expect(selectedColor).toBe(SKETCH_SELECTION_COLOR)
    expect(unselectedColor).toBe(UNCONSTRAINED_COLOR)
  })

  it('should prioritize selection over solver errors', () => {
    const selectedColor = getSegmentColor({
      isDraft: false,
      isHovered: false,
      isSelected: true,
      hasSolveErrors: true,
      freedom: 'Fixed',
      theme: DARK_THEME,
    })

    expect(selectedColor).toBe(SKETCH_SELECTION_COLOR)
  })

  it('should prioritize conflict over free and fixed', () => {
    const conflictColor = getSegmentColor({
      isDraft: false,
      isHovered: false,
      isSelected: false,
      freedom: 'Conflict',
      theme: DARK_THEME,
    })

    const freeColor = getSegmentColor({
      isDraft: false,
      isHovered: false,
      isSelected: false,
      freedom: 'Free',
      theme: DARK_THEME,
    })

    const fixedColor = getSegmentColor({
      isDraft: false,
      isHovered: false,
      isSelected: false,
      freedom: 'Fixed',
      theme: DARK_THEME,
    })

    expect(conflictColor).toBe(CONFLICT_COLOR)
    expect(freeColor).toBe(UNCONSTRAINED_COLOR)
    expect(fixedColor).toBe(DARK_CONSTRAINED_COLOR)
  })
})

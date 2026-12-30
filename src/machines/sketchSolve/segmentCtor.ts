import type {
  ApiObject,
  Expr,
  SegmentCtor,
} from '@rust/kcl-lib/bindings/FrontendApi'
import {
  isPointSegment,
  isCircleSegment,
  isControlPointSplineSegment,
} from '@src/machines/sketchSolve/constraints/constraintUtils'

/**
 * Helper function to build a segment ctor from a scene graph object.
 * Returns null if the object is not a segment or if required data is missing.
 */
export function buildSegmentCtorFromObject(
  obj: ApiObject,
  objects: Array<ApiObject>
): SegmentCtor | null {
  if (isPointSegment(obj)) {
    return {
      type: 'Point',
      position: {
        x: {
          type: 'Number',
          value: obj.kind.segment.position.x.value,
          units: obj.kind.segment.position.x.units,
        },
        y: {
          type: 'Number',
          value: obj.kind.segment.position.y.value,
          units: obj.kind.segment.position.y.units,
        },
      },
    }
  } else if (
    obj?.kind?.type === 'Segment' &&
    obj.kind?.segment?.type === 'Line'
  ) {
    const startPoint = getLinkedPoint({
      objects,
      pointId: obj.kind.segment.start,
    })
    const endPoint = getLinkedPoint({
      objects,
      pointId: obj.kind.segment.end,
    })
    if (!startPoint || !endPoint) {
      console.error('Failed to find linked points for Line segment', obj)
      return null
    }
    return {
      type: 'Line',
      start: startPoint,
      end: endPoint,
    }
  } else if (
    obj?.kind?.type === 'Segment' &&
    obj.kind?.segment?.type === 'Arc'
  ) {
    const centerPoint = getLinkedPoint({
      objects,
      pointId: obj.kind.segment.center,
    })
    const startPoint = getLinkedPoint({
      objects,
      pointId: obj.kind.segment.start,
    })
    const endPoint = getLinkedPoint({
      objects,
      pointId: obj.kind.segment.end,
    })
    if (!centerPoint || !startPoint || !endPoint) {
      console.error('Failed to find linked points for Arc segment', obj)
      return null
    }
    return {
      type: 'Arc',
      center: centerPoint,
      start: startPoint,
      end: endPoint,
      direction: obj.kind.segment.direction,
    }
  } else if (isCircleSegment(obj)) {
    const ctor = obj.kind.segment.ctor
    if (ctor.type !== 'Circle') {
      console.error('Failed to find circle ctor for Circle segment', obj)
      return null
    }
    const centerPoint = getLinkedPoint({
      objects,
      pointId: obj.kind.segment.center,
    })
    const startPoint = getLinkedPoint({
      objects,
      pointId: obj.kind.segment.start,
    })
    if (!centerPoint || !startPoint) {
      console.error('Failed to find linked points for Circle segment', obj)
      return null
    }
    return {
      type: 'Circle',
      center: centerPoint,
      start: startPoint,
    }
  } else if (isControlPointSplineSegment(obj)) {
    const points = obj.kind.segment.controls
      .map((pointId) => getLinkedPoint({ objects, pointId }))
      .filter((point) => point !== null)
    if (points.length !== obj.kind.segment.controls.length) {
      console.error(
        'Failed to find linked points for ControlPointSpline segment',
        obj
      )
      return null
    }
    return {
      type: 'ControlPointSpline',
      points,
      construction: obj.kind.segment.construction,
    }
  }
  return null
}

function getLinkedPoint({
  pointId,
  objects,
}: {
  pointId: number
  objects: Array<ApiObject>
}): { x: Expr; y: Expr } | null {
  const point = objects[pointId]
  if (!isPointSegment(point)) {
    return null
  }
  return {
    x: {
      type: 'Var',
      value: point.kind.segment.position.x.value,
      units: point.kind.segment.position.x.units,
    },
    y: {
      type: 'Var',
      value: point.kind.segment.position.y.value,
      units: point.kind.segment.position.y.units,
    },
  }
}

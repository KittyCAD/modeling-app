import type { ProjectionCurveView } from '@rust/kcl-lib/bindings/ProjectionCurveView'
import type { ProjectionView } from '@rust/kcl-lib/bindings/ProjectionView'
import { describe, expect, it } from 'vitest'
import {
  annotationText,
  flatnessTolerance,
  positionLabels,
  cutLine,
  geometry,
  sample,
} from '@src/lib/kcl/drawings/projectionGeometry'

const frame: ProjectionView['frame'] = {
  origin: [0, 0, 0],
  xAxis: [1, 0, 0],
  yAxis: [0, 1, 0],
}
describe('section geometry', () => {
  it('removes only the vector-font suffix from a tool callout', () => {
    expect(annotationText('H2-100-03\u00ed')).toBe('H2-100-03')
    expect(annotationText('Límite')).toBe('Límite')
  })
  it('decodes an engine flatness frame without rounding its tolerance', () => {
    expect(flatnessTolerance('{\u00b8_|.\\0\u00602\u0060}')).toBe('0.02')
    expect(flatnessTolerance('{\u00b8_|.\\0\u00602\u00600\u0060}')).toBe(
      '0.020'
    )
    expect(flatnessTolerance('H1-100-02')).toBeUndefined()
    expect(flatnessTolerance('{\u00b8_|..1}')).toBeUndefined()
  })
  it('moves a cutting line with its plane and parent center', () => {
    const line = cutLine(
      frame,
      { origin: [9, 0, 0], xAxis: [0, 1, 0], yAxis: [0, 0, 1] },
      2,
      0
    )
    expect(line?.x).toBe(7)
    expect(cutLine(frame, frame, 0, 0)).toBeUndefined()
  })
  it('samples a rational quadratic arc with a non-unit knot domain', () => {
    const points = sample({
      type: 'nurbs',
      controlPoints: [
        [1, 0],
        [1, 1],
        [0, 1],
      ],
      weights: [1, Math.SQRT1_2, 1],
      order: 3,
      knotVector: [2, 2, 2, 4, 4, 4],
    })
    expect(points[32][0]).toBeCloseTo(Math.SQRT1_2)
    expect(points[32][1]).toBeCloseTo(Math.SQRT1_2)
  })
  it('joins unordered edges and retains a bore in the even-odd hatch path', () => {
    const edge = (
      start: [number, number],
      end: [number, number]
    ): ProjectionCurveView => ({
      geometry: { type: 'line', start, end },
      visibility: 'visible',
      segmentIndex: 0,
      source: { type: 'edge', edgeId: 'edge', edgeIndex: 1, sectionIndex: 1 },
    })
    const curves = [
      edge([0, 0], [4, 0]),
      edge([4, 4], [4, 0]),
      edge([4, 4], [0, 4]),
      edge([0, 4], [0, 0]),
      edge([1, 1], [2, 1]),
      edge([2, 1], [2, 2]),
      edge([2, 2], [1, 1]),
    ]
    const view = {
      bodyId: 'tool',
      frame,
      curves,
      annotations: null,
      sectionLoops: [
        [0, 2, 1, 3],
        [4, 5, 6],
      ],
    }
    const labels = positionLabels(
      {
        ...view,
        annotations: [
          {
            id: 'one',
            text: 'A-1',
            tip: [1, 1],
            label: [1, 3],
            secondTip: null,
          },
          {
            id: 'two',
            text: 'A-2',
            tip: [2, 1],
            label: [1, 3],
            secondTip: null,
          },
        ],
      },
      { cx: 2, cy: 2, w: 4, h: 4 },
      4
    )
    expect(labels[0].tip).toEqual([1, 1])
    expect(labels[1].x - labels[0].x).toBeGreaterThanOrEqual(72)
    expect(labels[0].y).toBeLessThan(-8)
    expect(geometry(view)?.hatch.match(/Z/g)).toHaveLength(2)
    expect(geometry({ ...view, sectionLoops: [[1, 3]] })?.hatch).toBe('')
    const fragmented = {
      ...view,
      curves: [...curves, edge([4, 0.0002], [4, 4]), edge([4, 0.0002], [4, 0])],
      sectionLoops: [[0, 7, 8, 2, 3]],
    }
    expect(geometry(fragmented)?.hatch).toContain('4,0.0002')
  })
})

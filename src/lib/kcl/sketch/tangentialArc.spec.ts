import { scenePicks } from '@src/lib/kcl/sketch/scenePicks'
import type { ApiObject } from '@rust/kcl-lib/bindings/FrontendApi'
import { isPointSegment } from '@src/machines/sketchSolve/constraints/constraintUtils'
import { SKETCH_SOLVE_SNAPPING_PREVIEW_SPRITE } from '@src/machines/sketchSolve/snappingPreviewSprite'
import {
  createArcApiObject,
  createLineApiObject,
  createMockKclManager,
  createMockRustContext,
  createMockSceneInfra,
  createPointApiObject,
  createSceneGraphDelta,
} from '@src/machines/sketchSolve/tools/sketchToolTestUtils'
import {
  tangentEndpoint,
  finalizeArc,
  findTangentialArcCenter,
  resolveTangentInfoFromClick,
  resolveTangentialArcDirection,
} from '@src/lib/kcl/sketch/tangentialArc'
import { Group, Mesh, Sprite } from 'three'
import { describe, expect, it, vi } from 'vitest'

function createSketchApiObject({ id }: { id: number }): ApiObject {
  return {
    id,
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
}

describe('Tangential Arc', () => {
  describe('findTangentialArcCenter', () => {
    it('should solve center from tangent-normal and perpendicular bisector intersection', () => {
      const center = findTangentialArcCenter({
        startPoint: [0, 0],
        endPoint: [1, 1],
        tangentDirection: [1, 0],
      })

      expect(center).toEqual([0, 1])
    })

    it('should return null for collinear endpoint on tangent direction', () => {
      const center = findTangentialArcCenter({
        startPoint: [0, 0],
        endPoint: [2, 0],
        tangentDirection: [1, 0],
      })

      expect(center).toBeNull()
    })
  })

  describe('tangent endpoint picker', () => {
    it('should resolve point clicks from mouse position without relying on selected mesh ids', () => {
      const sceneInfra = createMockSceneInfra()
      const send = vi.fn()
      const sketch = createSketchApiObject({ id: 0 })
      const p1 = createPointApiObject({ id: 1, x: 0, y: 0 })
      const p2 = createPointApiObject({ id: 2, x: 20, y: 0 })
      if (isPointSegment(p1)) {
        p1.kind.segment.owner = 3
      }
      if (isPointSegment(p2)) {
        p2.kind.segment.owner = 3
      }
      const line = createLineApiObject({ id: 3, start: 1, end: 2 })
      const sceneGraphDelta = createSceneGraphDelta(
        [sketch, p1, p2, line],
        [0, 1, 2, 3]
      )

      scenePicks(
        {
          sceneInfra,
          rustContext: createMockRustContext(),
          sketchId: 0,
          fileSettings: {},
          report: vi.fn(),
          publish: vi.fn(),
          draft: vi.fn(),
          deleteDraft: vi.fn(),
          clearDraft: vi.fn(),
        },
        {
          send,
          getSnapshot: () => ({
            context: { sketchExecOutcome: { sceneGraphDelta } },
          }),
        }
      )(tangentEndpoint, send, new AbortController().signal)
      const callbacks = (sceneInfra.setCallbacks as any).mock.calls[0][0]
      const pointBody = new Mesh()
      pointBody.userData.type = 'POINT_SEGMENT_BODY'

      callbacks.onClick({
        mouseEvent: { which: 1 },
        intersectionPoint: {
          twoD: { x: 0, y: 0 },
        },
        selected: pointBody,
      })

      expect(send).toHaveBeenCalledWith({
        type: 'picked point',
        id: 1,
        sceneGraphDelta,
      })
    })

    it('shows the coincident badge preview when hovering a valid tangent endpoint', () => {
      const sceneInfra = createMockSceneInfra()
      const sketchSolveGroup = new Group()
      ;(sceneInfra.scene.getObjectByName as any).mockReturnValue(
        sketchSolveGroup
      )

      const send = vi.fn()
      const sketch = createSketchApiObject({ id: 0 })
      const p1 = createPointApiObject({ id: 1, x: 0, y: 0 })
      const p2 = createPointApiObject({ id: 2, x: 20, y: 0 })
      if (isPointSegment(p1)) {
        p1.kind.segment.owner = 3
      }
      if (isPointSegment(p2)) {
        p2.kind.segment.owner = 3
      }
      const line = createLineApiObject({ id: 3, start: 1, end: 2 })
      const sceneGraphDelta = createSceneGraphDelta(
        [sketch, p1, p2, line],
        [0, 1, 2, 3]
      )

      scenePicks(
        {
          sceneInfra,
          rustContext: createMockRustContext(),
          sketchId: 0,
          fileSettings: {},
          report: vi.fn(),
          publish: vi.fn(),
          draft: vi.fn(),
          deleteDraft: vi.fn(),
          clearDraft: vi.fn(),
        },
        {
          send,
          getSnapshot: () => ({
            context: { sketchExecOutcome: { sceneGraphDelta } },
          }),
        }
      )(tangentEndpoint, send, new AbortController().signal)
      const callbacks = (sceneInfra.setCallbacks as any).mock.calls[0][0]

      callbacks.onMove({
        intersectionPoint: {
          twoD: { x: 0, y: 0 },
        },
      })

      const previewSprite = sketchSolveGroup.getObjectByName(
        SKETCH_SOLVE_SNAPPING_PREVIEW_SPRITE
      )
      expect(previewSprite).toBeInstanceOf(Sprite)
      expect((previewSprite as Sprite).visible).toBe(true)
      expect(send).toHaveBeenCalledWith({
        type: 'update hovered id',
        data: {
          hoveredId: 1,
        },
      })
    })
  })

  describe('resolveTangentInfoFromClick', () => {
    it('should return null when clicking a line segment directly', () => {
      const p1 = createPointApiObject({ id: 1, x: 0, y: 0 })
      const p2 = createPointApiObject({ id: 2, x: 20, y: 0 })
      const line = createLineApiObject({ id: 3, start: 1, end: 2 })
      const sceneGraphDelta = createSceneGraphDelta([p1, p2, line], [1, 2, 3])

      const tangentInfo = resolveTangentInfoFromClick({
        clickedId: 3,
        sceneGraphDelta,
      })

      expect(tangentInfo).toBeNull()
    })

    it('should resolve endpoint owner line when clicking a point segment', () => {
      const p1 = createPointApiObject({ id: 1, x: 0, y: 0 })
      const p2 = createPointApiObject({ id: 2, x: 20, y: 0 })
      if (isPointSegment(p1)) {
        p1.kind.segment.owner = 3
      }
      if (isPointSegment(p2)) {
        p2.kind.segment.owner = 3
      }
      const line = createLineApiObject({ id: 3, start: 1, end: 2 })
      const sceneGraphDelta = createSceneGraphDelta([p1, p2, line], [1, 2, 3])

      const tangentInfoAtStart = resolveTangentInfoFromClick({
        clickedId: 1,
        sceneGraphDelta,
      })
      const tangentInfoAtEnd = resolveTangentInfoFromClick({
        clickedId: 2,
        sceneGraphDelta,
      })

      expect(tangentInfoAtStart).toEqual({
        ownerId: 3,
        tangentStart: { pointId: 1, position: [0, 0] },
        tangentDirection: [-1, 0],
      })
      expect(tangentInfoAtEnd).toEqual({
        ownerId: 3,
        tangentStart: { pointId: 2, position: [20, 0] },
        tangentDirection: [1, 0],
      })
    })

    it('should resolve endpoint owner arc when clicking an arc endpoint', () => {
      const center = createPointApiObject({ id: 1, x: 0, y: 0 })
      const start = createPointApiObject({ id: 2, x: 5, y: 0 })
      const end = createPointApiObject({ id: 3, x: 0, y: 5 })
      const arc = createArcApiObject({ id: 4, center: 1, start: 2, end: 3 })

      if (isPointSegment(center)) {
        center.kind.segment.owner = 4
      }
      if (isPointSegment(start)) {
        start.kind.segment.owner = 4
      }
      if (isPointSegment(end)) {
        end.kind.segment.owner = 4
      }

      const sceneGraphDelta = createSceneGraphDelta(
        [center, start, end, arc],
        [1, 2, 3, 4]
      )

      const tangentInfoAtStart = resolveTangentInfoFromClick({
        clickedId: 2,
        sceneGraphDelta,
      })
      const tangentInfoAtEnd = resolveTangentInfoFromClick({
        clickedId: 3,
        sceneGraphDelta,
      })
      const tangentInfoAtCenter = resolveTangentInfoFromClick({
        clickedId: 1,
        sceneGraphDelta,
      })

      expect(tangentInfoAtStart).toEqual({
        ownerId: 4,
        tangentStart: { pointId: 2, position: [5, 0] },
        tangentDirection: [0, -1],
      })
      expect(tangentInfoAtEnd).toEqual({
        ownerId: 4,
        tangentStart: { pointId: 3, position: [0, 5] },
        tangentDirection: [-1, 0],
      })
      expect(tangentInfoAtCenter).toBeNull()
    })

    it('reverses the smooth continuation direction at both endpoints of a clockwise arc', () => {
      const center = createPointApiObject({ id: 1, x: 0, y: 0 })
      const start = createPointApiObject({ id: 2, x: 5, y: 0, owner: 4 })
      const end = createPointApiObject({ id: 3, x: 0, y: 5, owner: 4 })
      const arc = createArcApiObject({
        id: 4,
        center: 1,
        start: 2,
        end: 3,
        direction: 'cw',
      })
      const sceneGraphDelta = createSceneGraphDelta(
        [center, start, end, arc],
        [1, 2, 3, 4]
      )

      const tangentInfoAtStart = resolveTangentInfoFromClick({
        clickedId: 2,
        sceneGraphDelta,
      })
      const tangentInfoAtEnd = resolveTangentInfoFromClick({
        clickedId: 3,
        sceneGraphDelta,
      })

      expect(tangentInfoAtStart).toMatchObject({
        ownerId: 4,
        tangentStart: { pointId: 2, position: [5, 0] },
      })
      expect(tangentInfoAtStart?.tangentDirection[0]).toBeCloseTo(0)
      expect(tangentInfoAtStart?.tangentDirection[1]).toBeCloseTo(1)
      expect(tangentInfoAtEnd).toMatchObject({
        ownerId: 4,
        tangentStart: { pointId: 3, position: [0, 5] },
      })
      expect(tangentInfoAtEnd?.tangentDirection[0]).toBeCloseTo(1)
      expect(tangentInfoAtEnd?.tangentDirection[1]).toBeCloseTo(0)
    })

    it('should return null when the clicked segment is not a line/line endpoint', () => {
      const center = createPointApiObject({ id: 1, x: 0, y: 0 })
      const start = createPointApiObject({ id: 2, x: 10, y: 0 })
      const end = createPointApiObject({ id: 3, x: 0, y: 10 })
      const arc = createArcApiObject({ id: 4, center: 1, start: 2, end: 3 })
      const sceneGraphDelta = createSceneGraphDelta(
        [center, start, end, arc],
        [1, 2, 3, 4]
      )

      const tangentInfo = resolveTangentInfoFromClick({
        clickedId: 4,
        sceneGraphDelta,
      })

      expect(tangentInfo).toBeNull()
    })
  })

  describe('resolveTangentialArcDirection', () => {
    it('selects CCW when endpoint is on the left side of tangent direction', () => {
      const result = resolveTangentialArcDirection([0, 0], [1, 1], [1, 0])

      expect(result).toBe('ccw')
    })

    it('selects CW when endpoint is on the right side of tangent direction', () => {
      const result = resolveTangentialArcDirection([0, 0], [1, -1], [1, 0])

      expect(result).toBe('cw')
    })
  })

  describe('finalizeArc', () => {
    it('writes CW direction without reversing the tangent and free endpoints', async () => {
      const rustContext = createMockRustContext()
      const kclManager = createMockKclManager()
      const editSegmentsSpy = vi.spyOn(rustContext, 'editSegments')
      const addConstraintSpy = vi.spyOn(rustContext, 'addConstraint')
      const center = createPointApiObject({ id: 1, x: 0, y: -1 })
      const start = createPointApiObject({ id: 2, x: 0, y: 0 })
      const end = createPointApiObject({ id: 3, x: 1, y: -1 })
      const arc = createArcApiObject({ id: 4, center: 1, start: 2, end: 3 })
      editSegmentsSpy.mockResolvedValue({
        kclSource: { text: 'edit' },
        sceneGraphDelta: createSceneGraphDelta([center, start, end, arc], [4]),
      })
      addConstraintSpy
        .mockResolvedValueOnce({
          kclSource: { text: 'coincident' },
          sceneGraphDelta: createSceneGraphDelta([], [11]),
        })
        .mockResolvedValueOnce({
          kclSource: { text: 'tangent' },
          sceneGraphDelta: createSceneGraphDelta([], [12]),
        })

      await finalizeArc({
        arcId: 4,
        endPoint: [1, -1],
        tangentInfo: {
          ownerId: 5,
          tangentStart: {
            pointId: 2,
            position: [0, 0],
          },
          tangentDirection: [1, 0],
        },
        rustContext,
        fileSettings: kclManager.fileSettings,
        sketchId: 7,
      })

      expect(editSegmentsSpy).toHaveBeenCalledWith(
        0,
        7,
        [
          {
            id: 4,
            ctor: expect.objectContaining({
              type: 'Arc',
              direction: 'cw',
              start: expect.objectContaining({
                x: expect.objectContaining({ value: 0 }),
                y: expect.objectContaining({ value: 0 }),
              }),
              end: expect.objectContaining({
                x: expect.objectContaining({ value: 1 }),
                y: expect.objectContaining({ value: -1 }),
              }),
            }),
          },
        ],
        expect.anything()
      )
    })

    it('adds a coincident constraint for a snapped free endpoint before tangent constraints', async () => {
      const rustContext = createMockRustContext()
      const kclManager = createMockKclManager()
      const editSegmentsSpy = vi.spyOn(rustContext, 'editSegments')
      const addConstraintSpy = vi.spyOn(rustContext, 'addConstraint')
      const center = createPointApiObject({ id: 1, x: 0, y: 1 })
      const start = createPointApiObject({ id: 2, x: 0, y: 0 })
      const end = createPointApiObject({ id: 3, x: 1, y: 1 })
      const arc = createArcApiObject({ id: 4, center: 1, start: 2, end: 3 })
      ;(rustContext.editSegments as any).mockResolvedValue({
        kclSource: { text: 'edit' },
        sceneGraphDelta: createSceneGraphDelta([center, start, end, arc], [4]),
      })
      ;(rustContext.addConstraint as any)
        .mockResolvedValueOnce({
          kclSource: { text: 'snap' },
          sceneGraphDelta: createSceneGraphDelta([], [10]),
        })
        .mockResolvedValueOnce({
          kclSource: { text: 'coincident' },
          sceneGraphDelta: createSceneGraphDelta([], [11]),
        })
        .mockResolvedValueOnce({
          kclSource: { text: 'tangent' },
          sceneGraphDelta: createSceneGraphDelta([], [12]),
        })

      const result = await finalizeArc({
        arcId: 4,
        endPoint: [1, 1],
        endSnapTarget: { type: 'point', id: 99 },
        tangentInfo: {
          ownerId: 5,
          tangentStart: {
            pointId: 2,
            position: [0, 0],
          },
          tangentDirection: [1, 0],
        },
        rustContext,
        fileSettings: kclManager.fileSettings,
        sketchId: 7,
      })

      expect(editSegmentsSpy).toHaveBeenCalledWith(
        0,
        7,
        [
          {
            id: 4,
            ctor: expect.objectContaining({
              type: 'Arc',
              direction: 'ccw',
            }),
          },
        ],
        expect.anything()
      )

      expect(addConstraintSpy).toHaveBeenNthCalledWith(
        1,
        0,
        7,
        {
          type: 'Coincident',
          segments: [3, 99],
        },
        expect.anything()
      )
      expect(addConstraintSpy).toHaveBeenNthCalledWith(
        2,
        0,
        7,
        {
          type: 'Coincident',
          segments: [2, 2],
        },
        expect.anything()
      )
      expect(addConstraintSpy).toHaveBeenNthCalledWith(
        3,
        0,
        7,
        {
          type: 'Tangent',
          input: [5, 4],
        },
        expect.anything(),
        true
      )
      expect(result).toEqual({
        kclSource: { text: 'tangent' },
        sceneGraphDelta: {
          ...createSceneGraphDelta([], [12]),
          new_objects: [4, 10, 11, 12],
        },
        checkpointId: null,
      })
    })
  })
})

import { describe, expect, it, vi } from 'vitest'
import {
  createArcApiObject,
  createMockKclManager,
  createMockRustContext,
  createPointApiObject,
  createSceneGraphDelta,
} from '@src/machines/sketchSolve/tools/sketchToolTestUtils'
import { addDraftPoint, finalizeArc } from '@src/lib/kcl/sketch/threePointArc'

describe('Three-Point Arc', () => {
  describe('addDraftPoint', () => {
    it('adds a coincident constraint when the draft point is snapped', async () => {
      const rustContext = createMockRustContext()
      const kclManager = createMockKclManager()
      const addConstraintSpy = vi.spyOn(rustContext, 'addConstraint')
      ;(rustContext.addSegment as any).mockResolvedValue({
        kclSource: { text: 'point' },
        sceneGraphDelta: createSceneGraphDelta(
          [createPointApiObject({ id: 1, x: 10, y: 20 })],
          [1]
        ),
      })
      ;(rustContext.addConstraint as any).mockResolvedValue({
        kclSource: { text: 'snap' },
        sceneGraphDelta: createSceneGraphDelta([], [10]),
      })

      const result = await addDraftPoint({
        point: [10, 20],
        snapTarget: { type: 'origin' },
        rustContext,
        fileSettings: kclManager.fileSettings,
        sketchId: 7,
      })

      expect(addConstraintSpy).toHaveBeenCalledWith(
        0,
        7,
        {
          type: 'Coincident',
          segments: [1, 'ORIGIN'],
        },
        expect.anything()
      )
      expect(result).toEqual({
        kclSource: { text: 'snap' },
        sceneGraphDelta: {
          ...createSceneGraphDelta([], [10]),
          new_objects: [1, 10],
        },
        pointId: 1,
        point: [10, 20],
        snapTarget: { type: 'origin' },
      })
    })
  })

  describe('finalizeArc', () => {
    it('keeps the draft when the three points are collinear', async () => {
      const rustContext = createMockRustContext()
      // The circle helper falls back to the centroid with a nonzero radius.
      Object.defineProperty(rustContext, 'wasmInstancePromise', {
        value: Promise.resolve({
          calculate_circle_from_3_points: () => ({
            center_x: 3,
            center_y: 0,
            radius: 4,
          }),
        }),
      })
      const edit = vi.spyOn(rustContext, 'editSegments').mockResolvedValue({
        kclSource: { text: '' },
        sceneGraphDelta: createSceneGraphDelta([]),
        checkpointId: null,
      })
      const remove = vi.spyOn(rustContext, 'deleteObjects')

      const result = await finalizeArc({
        arcId: 7,
        startPoint: [0, 0],
        startPointId: 1,
        throughPoint: [2, 0],
        throughPointId: 2,
        endPoint: [7, 0],
        rustContext,
        fileSettings: { defaultLengthUnit: 'mm' },
        sketchId: 7,
      })

      expect(result).toEqual({
        error: 'Cannot create arc from collinear points',
      })
      expect(edit).not.toHaveBeenCalled()
      expect(remove).not.toHaveBeenCalled()
    })

    it('adds coincident constraints for snapped arc endpoints before draft point cleanup', async () => {
      const rustContext = createMockRustContext()
      Object.defineProperty(rustContext, 'wasmInstancePromise', {
        value: Promise.resolve({
          calculate_circle_from_3_points: () => ({
            center_x: 1,
            center_y: 0,
            radius: 1,
          }),
        }),
      })
      const kclManager = createMockKclManager()
      const editSegmentsSpy = vi.spyOn(rustContext, 'editSegments')
      const addConstraintSpy = vi.spyOn(rustContext, 'addConstraint')
      const deleteObjectsSpy = vi.spyOn(rustContext, 'deleteObjects')
      const center = createPointApiObject({ id: 4, x: 1, y: 0 })
      const arcStart = createPointApiObject({ id: 5, x: 0, y: 0 })
      const arcEnd = createPointApiObject({ id: 6, x: 2, y: 0 })
      const arc = createArcApiObject({ id: 7, center: 4, start: 5, end: 6 })
      ;(rustContext.editSegments as any).mockResolvedValue({
        kclSource: { text: 'edit' },
        sceneGraphDelta: createSceneGraphDelta(
          [center, arcStart, arcEnd, arc],
          [7]
        ),
      })
      ;(rustContext.addConstraint as any)
        .mockResolvedValueOnce({
          kclSource: { text: 'start-snap' },
          sceneGraphDelta: createSceneGraphDelta([], [10]),
        })
        .mockResolvedValueOnce({
          kclSource: { text: 'end-snap' },
          sceneGraphDelta: createSceneGraphDelta([], [11]),
        })
      ;(rustContext.deleteObjects as any).mockResolvedValue({
        kclSource: { text: 'delete' },
        sceneGraphDelta: createSceneGraphDelta([], [12]),
      })

      const result = await finalizeArc({
        arcId: 7,
        startPoint: [0, 0],
        startPointId: 1,
        firstClickSnapTarget: { type: 'point', id: 98 },
        throughPoint: [1, 1],
        throughPointId: 2,
        endPoint: [2, 0],
        lastClickSnapTarget: { type: 'point', id: 99 },
        rustContext,
        fileSettings: kclManager.fileSettings,
        sketchId: 7,
      })

      expect(addConstraintSpy).toHaveBeenNthCalledWith(
        1,
        0,
        7,
        {
          type: 'Coincident',
          segments: [5, 98],
        },
        expect.anything()
      )
      expect(addConstraintSpy).toHaveBeenNthCalledWith(
        2,
        0,
        7,
        {
          type: 'Coincident',
          segments: [6, 99],
        },
        expect.anything()
      )
      expect(addConstraintSpy).toHaveBeenCalledTimes(2)
      expect(editSegmentsSpy).toHaveBeenCalledWith(
        0,
        7,
        [
          {
            id: 7,
            ctor: expect.objectContaining({
              type: 'Arc',
              direction: 'cw',
              start: expect.objectContaining({
                x: expect.objectContaining({ value: 0 }),
                y: expect.objectContaining({ value: 0 }),
              }),
              end: expect.objectContaining({
                x: expect.objectContaining({ value: 2 }),
                y: expect.objectContaining({ value: 0 }),
              }),
            }),
          },
        ],
        expect.anything(),
        false,
        undefined,
        true
      )
      expect(result).toEqual({
        kclSource: { text: 'delete' },
        sceneGraphDelta: {
          ...createSceneGraphDelta([], [12]),
          new_objects: [7, 10, 11, 12],
        },
        checkpointId: null,
      })
      expect(deleteObjectsSpy).toHaveBeenCalledWith(
        0,
        7,
        [],
        [1, 2],
        expect.anything(),
        true
      )
    })
  })
})

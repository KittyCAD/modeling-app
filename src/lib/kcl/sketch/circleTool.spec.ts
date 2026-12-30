import {
  createDraftCircle,
  commitCircle,
  CircleTool,
} from '@src/lib/kcl/sketch/circleTool'
import { startSketchTool } from '@src/lib/kcl/sketch/workflow'
import { scenePicks } from '@src/lib/kcl/sketch/scenePicks'
import {
  createCircleApiObject,
  createMockKclManager,
  createMockRustContext,
  createMockSceneInfra,
  createPointApiObject,
  createSceneGraphDelta,
} from '@src/machines/sketchSolve/tools/sketchToolTestUtils'
import { segmentUtilsMap } from '@src/machines/sketchSolve/segments'
import { describe, expect, it, vi } from 'vitest'
describe('Center Circle', () => {
  describe('draft creation and commit', () => {
    it('creates a circle segment using the circle label', async () => {
      const rustContext = createMockRustContext()
      const spiedFn = vi.spyOn(rustContext, 'addSegment')
      const kclManager = createMockKclManager()
      const sceneGraphDelta = createSceneGraphDelta(
        [createCircleApiObject({ id: 3, start: 2 })],
        [3]
      )
      ;(rustContext.addSegment as any).mockResolvedValue({
        kclSource: { text: 'circle' },
        sceneGraphDelta,
      })

      const result = await createDraftCircle({
        centerPoint: [10, 20],
        rustContext,
        fileSettings: kclManager.fileSettings,
        sketchId: 7,
      })

      expect(spiedFn).toHaveBeenCalledWith(
        0,
        7,
        {
          type: 'Circle',
          center: {
            x: { type: 'Var', value: 10, units: 'Mm' },
            y: { type: 'Var', value: 20, units: 'Mm' },
          },
          start: {
            x: { type: 'Var', value: 10.1, units: 'Mm' },
            y: { type: 'Var', value: 20, units: 'Mm' },
          },
        },
        'circle',
        expect.any(Object),
        false
      )
      expect(result).toMatchObject({
        kclSource: { text: 'circle' },
        sceneGraphDelta,
      })
    })

    it('adds coincident constraints for snapped center and radius points', async () => {
      const rustContext = createMockRustContext()
      const kclManager = createMockKclManager()
      const addConstraintSpy = vi.spyOn(rustContext, 'addConstraint')
      const centerPoint = createPointApiObject({ id: 1, x: 10, y: 20 })
      const startPoint = createPointApiObject({ id: 2, x: 30, y: 40 })
      const circleObj = createCircleApiObject({ id: 3, center: 1, start: 2 })
      const addSegmentResult = {
        kclSource: { text: 'circle' },
        sceneGraphDelta: createSceneGraphDelta(
          [centerPoint, startPoint, circleObj],
          [1, 2, 3]
        ),
      }
      const centerSnapResult = {
        kclSource: { text: 'center-snap' },
        sceneGraphDelta: createSceneGraphDelta(
          [centerPoint, startPoint, circleObj],
          [10]
        ),
      }
      const startSnapResult = {
        kclSource: { text: 'start-snap' },
        sceneGraphDelta: createSceneGraphDelta(
          [centerPoint, startPoint, circleObj],
          [11]
        ),
      }
      ;(rustContext.addSegment as any).mockResolvedValue(addSegmentResult)
      ;(rustContext.addConstraint as any)
        .mockResolvedValueOnce(centerSnapResult)
        .mockResolvedValueOnce(startSnapResult)

      vi.spyOn(rustContext, 'editSegments').mockResolvedValue({
        kclSource: { text: 'resized' },
        sceneGraphDelta: createSceneGraphDelta([
          centerPoint,
          startPoint,
          circleObj,
        ]),
      })
      const draft = await createDraftCircle({
        centerPoint: [10, 20],
        centerSnapTarget: { type: 'origin' },
        rustContext,
        fileSettings: kclManager.fileSettings,
        sketchId: 7,
      })
      expect(draft).not.toHaveProperty('error')
      const result = await commitCircle({
        centerPoint: [10, 20],
        startPoint: [30, 40],
        circleId: 3,
        startSnapTarget: { type: 'point', id: 99 },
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
          segments: [1, 'ORIGIN'],
        },
        expect.anything()
      )
      expect(addConstraintSpy).toHaveBeenNthCalledWith(
        2,
        0,
        7,
        {
          type: 'Coincident',
          segments: [2, 99],
        },
        expect.anything(),
        true
      )
      expect(result).toEqual({
        kclSource: { text: 'start-snap' },
        sceneGraphDelta: {
          ...startSnapResult.sceneGraphDelta,
          new_objects: [11],
        },
        checkpointId: null,
      })
    })
  })
})

it.each(['escape', 'commit'] as const)(
  'drains a radius preview before %s',
  async (action) => {
    const sceneInfra = createMockSceneInfra()
    const rustContext = createMockRustContext()
    const host = {
      sceneInfra,
      rustContext,
      fileSettings: createMockKclManager().fileSettings,
      sketchId: 0,
      report: vi.fn(),
      draft: vi.fn(),
      clearDraft: vi.fn(),
      deleteDraft: vi.fn(),
      publish: vi.fn(),
    }
    const result = {
      kclSource: { text: 'circle' },
      sceneGraphDelta: createSceneGraphDelta(
        [createCircleApiObject({ id: 3, start: 2 })],
        [3]
      ),
    }
    vi.spyOn(rustContext, 'addSegment').mockResolvedValue(result)
    const preview = Promise.withResolvers<typeof result>()
    const commit = Promise.withResolvers<typeof result>()
    const edit = vi
      .spyOn(rustContext, 'editSegments')
      .mockReturnValueOnce(preview.promise)
      .mockReturnValueOnce(commit.promise)
    const remove = vi
      .spyOn(segmentUtilsMap.ArcSegment, 'removePreviewCircle')
      .mockImplementation(() => {})
    const draw = vi
      .spyOn(segmentUtilsMap.ArcSegment, 'updatePreviewCircle')
      .mockImplementation(() => {})
    const done = vi.fn()
    const session = startSketchTool(
      CircleTool,
      host,
      scenePicks(host, {}),
      done
    )
    try {
      session.send({ type: 'add point', data: [10, 10] })
      await vi.waitFor(() => expect(host.draft).toHaveBeenCalled())
      const move = vi.mocked(sceneInfra.setCallbacks).mock.lastCall?.[0]
        .onMove as (args: unknown) => void
      for (const x of [15, 18])
        move({
          intersectionPoint: { twoD: { x, y: 10 } },
          mouseEvent: new MouseEvent('mousemove', { shiftKey: true }),
        })
      expect(draw).toHaveBeenCalledWith(expect.objectContaining({ radius: 5 }))
      session.send(
        action === 'escape'
          ? { type: 'escape' }
          : { type: 'add point', data: [25, 10] }
      )
      expect(remove).toHaveBeenCalled()
      expect(edit).toHaveBeenCalledTimes(1)
      expect(host.deleteDraft).not.toHaveBeenCalled()
      preview.resolve(result)
      if (action === 'commit') {
        await vi.waitFor(() => expect(edit).toHaveBeenCalledTimes(2))
        expect(edit.mock.calls[1][2]).toMatchObject([
          { id: 3, ctor: { start: { x: { value: 25 } } } },
        ])
        session.send({ type: 'unequip' })
        expect(done).not.toHaveBeenCalled()
        commit.resolve(result)
      }
      await vi.waitFor(() => expect(done).toHaveBeenCalledOnce())
      expect(host.report).not.toHaveBeenCalled()
      expect(host.publish).toHaveBeenCalledTimes(action === 'escape' ? 1 : 2)
      if (action === 'escape') expect(host.deleteDraft).toHaveBeenCalledOnce()
      else {
        expect(host.clearDraft).toHaveBeenCalledOnce()
        expect(host.publish).toHaveBeenLastCalledWith(result, true)
        expect(host.deleteDraft).not.toHaveBeenCalled()
      }
    } finally {
      await session.dispose()
      draw.mockRestore()
      remove.mockRestore()
    }
  }
)

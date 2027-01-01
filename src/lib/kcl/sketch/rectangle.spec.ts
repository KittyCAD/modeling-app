import { driveTool } from '@src/lib/kcl/sketch/driveTool.testUtils'
import { rectangles } from '@src/lib/kcl/sketch/rectangle'
import * as edits from '@src/lib/kcl/sketch/rectUtils'
import type { PickStage } from '@src/lib/kcl/sketch/workflow'
import {
  createMockSceneInfra,
  createMockRustContext,
  createSceneGraphDelta,
} from '@src/machines/sketchSolve/tools/sketchToolTestUtils'
import { it, expect, vi, afterEach } from 'vitest'

afterEach(() => vi.restoreAllMocks())

it.each(rectangles)(
  'rejects degenerate picks and clears the draft on Escape for $id',
  async (tool) => {
    const result = {
      kclSource: { text: 'draft' },
      sceneGraphDelta: createSceneGraphDelta([]),
      draft: {
        lineIds: [1, 2, 3, 4] as [number, number, number, number],
        segmentIds: [1, 2, 3, 4],
        constraintIds: [],
        originPointId: 5,
      },
    }
    const create = vi
      .spyOn(edits, 'createDraftRectangle')
      .mockResolvedValue(result)
    const aligned = vi
      .spyOn(edits, 'updateDraftRectangleAligned')
      .mockResolvedValue(result)
    const angled = vi
      .spyOn(edits, 'updateDraftRectangleAngled')
      .mockResolvedValue(result)
    const pick = vi.fn<(stage: PickStage) => void>()
    const host = {
      sceneInfra: createMockSceneInfra(),
      rustContext: createMockRustContext(),
      fileSettings: {},
      sketchId: 0,
      report: vi.fn(),
      draft: vi.fn(),
      clearDraft: vi.fn(),
      deleteDraft: vi.fn(),
      publish: vi.fn(),
      signal: new AbortController().signal,
      pick,
    }
    const steps = driveTool(tool, host)
    await steps.next()
    await steps.next({
      type: 'add point',
      data: [0, 0],
      snapTarget: { type: 'origin' },
    })
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        origin: [0, 0],
        snapTarget: { type: 'origin' },
      })
    )
    const stage = pick.mock.lastCall?.[0]
    if (stage?.kind !== 'preview')
      return expect.fail('Expected a rectangle preview')
    expect(stage.exclude).toEqual(result.draft.segmentIds)
    await stage.move([0.01, 0.01])
    await steps.next({ type: 'add point', data: [0.01, 0.01] })
    expect(angled).not.toHaveBeenCalled()
    expect(aligned).not.toHaveBeenCalled()
    await steps.next({ type: 'add point', data: [10, 0] })
    if (tool.id === 'angledRectTool') {
      await steps.next({ type: 'add point', data: [12, 0.01] })
      const third = pick.mock.lastCall?.[0]
      if (third?.kind !== 'preview') return expect.fail('Expected a third pick')
      await third.move([12, 5])
      expect(angled).toHaveBeenCalledWith(
        expect.objectContaining({
          p2: [10, 0],
          p3: [12, 5],
          createCheckpoint: false,
        })
      )
    } else {
      expect(await stage.move([10, 0])).toMatchObject({
        suppressExecOutcomeIssues: true,
      })
    }
    expect(host.publish).not.toHaveBeenCalled()
    await steps.next({ type: 'escape' })
    expect(host.deleteDraft).toHaveBeenCalledOnce()
    expect(pick).toHaveBeenLastCalledWith({ kind: 'point' })
    expect((await steps.next({ type: 'escape' })).done).toBe(true)
  }
)

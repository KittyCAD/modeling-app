import { scenePicks } from '@src/lib/kcl/sketch/scenePicks'
import {
  createMockKclManager,
  createMockRustContext,
  createMockSceneInfra,
  createSceneGraphDelta,
} from '@src/machines/sketchSolve/tools/sketchToolTestUtils'
import { Vector2 } from 'three'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('@src/lib/settings/settingsUtils', () => ({
  jsAppSettings: () => ({}),
}))

vi.mock('@src/machines/sketchSolve/tools/toolSnappingUtils', () => ({
  clearToolSnappingState: vi.fn(),
  getBestSnappingCandidate: vi.fn(() => ({
    target: { type: 'grid' },
    distance: 0,
    position: [20.25, 30.5],
  })),
  sendHoveredSnappingCandidate: vi.fn(),
  updateToolSnappingPreview: vi.fn(),
}))

afterEach(() => {
  vi.clearAllMocks()
  vi.unstubAllGlobals()
})

describe('scenePicks', () => {
  it('moves the line draft point to the snapped grid position', async () => {
    let onMove: ((args: unknown) => Promise<void>) | undefined
    const sceneInfra = createMockSceneInfra()
    vi.mocked(sceneInfra.setCallbacks).mockImplementation((callbacks) => {
      onMove = callbacks.onMove as typeof onMove
    })
    const rustContext = createMockRustContext()
    const editSegments = vi
      .spyOn(rustContext, 'editSegments')
      .mockResolvedValue({
        kclSource: { text: 'updated' },
        sceneGraphDelta: createSceneGraphDelta([]),
      })
    const self = {
      send: vi.fn(),
    }
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      callback(0)
      return 1
    })

    const lifetime = new AbortController()
    const release = scenePicks(
      {
        sceneInfra,
        rustContext,
        sketchId: 0,
        fileSettings: createMockKclManager().fileSettings,
        draft: vi.fn(),
        publish: vi.fn(),
        report: vi.fn(),
        clearDraft: vi.fn(),
        deleteDraft: vi.fn(),
      },
      self
    )({ kind: 'endpoint', id: 7 }, self.send, lifetime.signal)
    expect(onMove).toBeTypeOf('function')
    await onMove?.({
      intersectionPoint: {
        twoD: new Vector2(20.37, 30.62),
      },
      mouseEvent: new MouseEvent('mousemove'),
    })

    lifetime.abort()
    await release()
    expect(editSegments).toHaveBeenCalledWith(
      0,
      0,
      [
        {
          id: 7,
          ctor: {
            type: 'Point',
            position: {
              x: { type: 'Var', value: 20.25, units: 'Mm' },
              y: { type: 'Var', value: 30.5, units: 'Mm' },
            },
          },
        },
      ],
      {}
    )
  })
})

it('uses the same snapped position for a preview and its final pick', async () => {
  const sceneInfra = createMockSceneInfra()
  const send = vi.fn()
  const move = vi.fn(async () => undefined)
  const abort = new AbortController()
  const release = scenePicks(
    {
      sceneInfra,
      rustContext: createMockRustContext(),
      sketchId: 0,
      fileSettings: {},
      draft: vi.fn(),
      clearDraft: vi.fn(),
      deleteDraft: vi.fn(),
      report: vi.fn(),
      publish: vi.fn(),
    },
    {}
  )({ kind: 'preview', exclude: [1, 2], move }, send, abort.signal)
  const callbacks = vi.mocked(sceneInfra.setCallbacks).mock.lastCall?.[0]
  const args = {
    intersectionPoint: { twoD: new Vector2(20.37, 30.62) },
    mouseEvent: { which: 1 },
  }
  await (callbacks?.onMove as (args: unknown) => Promise<void>)(args)
  ;(callbacks?.onClick as (args: unknown) => void)(args)
  expect(move).toHaveBeenCalledWith([20.25, 30.5])
  expect(send).toHaveBeenCalledWith(
    expect.objectContaining({
      type: 'add point',
      data: [20.25, 30.5],
      snapTarget: { type: 'grid' },
    })
  )
  abort.abort()
  await release()
})

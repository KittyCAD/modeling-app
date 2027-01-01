import { trim } from '@src/lib/kcl/sketch/trim'
import { scenePicks } from '@src/lib/kcl/sketch/scenePicks'
import { startSketchTool } from '@src/lib/kcl/sketch/workflow'
import {
  createMockRustContext,
  createMockSceneInfra,
  createSceneGraphDelta,
} from '@src/machines/sketchSolve/tools/sketchToolTestUtils'
import { Group } from 'three'
import { expect, it, vi } from 'vitest'

function setup() {
  const sceneInfra = createMockSceneInfra()
  const group = new Group()
  vi.spyOn(sceneInfra.scene, 'getObjectByName').mockReturnValue(group)
  const executeTrim = vi.fn()
  const rustContext = Object.assign(createMockRustContext(), { executeTrim })
  Object.assign(sceneInfra, {
    screenSpaceDistance: ([x]: number[], [next]: number[]) =>
      Math.abs(x - next),
  })
  const host = {
    sceneInfra,
    rustContext,
    sketchId: 2,
    fileSettings: {},
    draft: vi.fn(),
    report: vi.fn(),
    clearDraft: vi.fn(),
    deleteDraft: vi.fn(),
    publish: vi.fn(),
  }
  const done = vi.fn()
  const listen = vi.fn(scenePicks(host, {}))
  const session = startSketchTool(trim, host, listen, done)
  function draw() {
    const handlers = vi.mocked(sceneInfra.setCallbacks).mock
      .lastCall?.[0] as Record<string, (args?: unknown) => void>
    handlers.onAreaSelectStart({ startPoint: { twoD: { x: 1, y: 0 } } })
    for (const x of [4, 6, 12])
      handlers.onAreaSelect({ currentPoint: { twoD: { x, y: 1 } } })
    return handlers.onAreaSelectEnd
  }
  return { group, executeTrim, session, draw, host, done, listen }
}

it('cancels the preview on Escape and ignores a late release', async () => {
  const { group, executeTrim, draw, session, done, listen } = setup()
  const release = draw()
  expect(group.children).toHaveLength(1)
  session.send({ type: 'escape' })
  expect(group.children).toHaveLength(0)
  await vi.waitFor(() => expect(listen).toHaveBeenCalledTimes(2))
  release()
  expect(executeTrim).not.toHaveBeenCalled()
  session.send({ type: 'escape' })
  await vi.waitFor(() => expect(done).toHaveBeenCalledOnce())
})

it.each([true, false])(
  'samples the stroke once and publishes only changed geometry (changed=%s)',
  async (operationsPerformed) => {
    const { group, executeTrim, draw, session, host, listen } = setup()
    const result = {
      operationsPerformed,
      kclSource: { text: 'trimmed' },
      sceneGraphDelta: createSceneGraphDelta([]),
      checkpointId: 9,
    }
    executeTrim.mockResolvedValue(result)
    draw()()
    await vi.waitFor(() => expect(listen).toHaveBeenCalledTimes(2))
    expect(group.children).toHaveLength(0)
    expect(executeTrim).toHaveBeenCalledWith(
      0,
      2,
      [
        [1, 0],
        [6, 1],
        [12, 1],
      ],
      expect.anything()
    )
    expect(host.report).not.toHaveBeenCalled()
    if (operationsPerformed)
      expect(host.publish).toHaveBeenCalledWith(result, true)
    else expect(host.publish).not.toHaveBeenCalled()
    await session.dispose()
  }
)

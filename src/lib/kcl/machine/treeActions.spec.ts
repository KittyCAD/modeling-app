import { expect, it, onTestFinished, vi } from 'vitest'
import {
  headlessSceneControls,
  buildModelingMachineInput,
} from '@src/unitTestUtils'
import { createModelingSession } from '@src/lib/kcl/modeling/sessionController'
import { treeActions } from '@src/lib/kcl/machine/treeActions'

it('observes plane acquisition and cancellation between renders', async () => {
  const actor = createModelingSession(await buildModelingMachineInput(), {
    controls: headlessSceneControls,
  }).start()
  onTestFinished(() => actor.stop())
  const actions = treeActions(actor, vi.fn(), actor, vi.fn())
  expect(actions.pickingPlane.value).toBe(false)
  actor.enterSketch()
  expect(actions.pickingPlane.peek()).toBe(true)
  actor.cancel()
  expect(actions.pickingPlane.peek()).toBe(false)
})
it('routes both steps of a new sketch through the scene input guard', async () => {
  const actor = createModelingSession(await buildModelingMachineInput(), {
    controls: headlessSceneControls,
  }).start()
  onTestFinished(() => actor.stop())
  const input = vi.fn(),
    send = vi.fn()
  treeActions(
    actor,
    input,
    { runCommand: send, editSketch: send },
    vi.fn()
  ).startSketch('XY')
  expect(input.mock.calls).toEqual([
    [{ type: 'Enter sketch', data: { forceNewSketch: true } }],
    [{ type: 'Select sketch solve plane', data: 'XY' }],
  ])
  expect(send).not.toHaveBeenCalled()
})

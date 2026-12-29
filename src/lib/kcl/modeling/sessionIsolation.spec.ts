import type { ModelingServices } from '@src/lib/kcl/modeling/sessionController'
import type { ModelingMachineEvent } from '@src/lib/kcl/modeling/interactionSession'
import { createModelingSession } from '@src/lib/kcl/modeling/sessionController'
import { expect, it, vi } from 'vitest'
vi.mock('@src/lib/boot', () => ({
  app: {},
  useApp: vi.fn(),
}))
import {
  headlessSceneControls,
  buildModelingMachineInput,
} from '@src/unitTestUtils'

// Scene startup is outside these binding tests; transitions and context creation use the real machine.
const machine: Partial<ModelingServices> = {
  controls: headlessSceneControls,
}
async function start() {
  return createModelingSession(
    await buildModelingMachineInput(),
    machine
  ).start()
}
it('isolates plane changes from sibling views and selection subscribers', async () => {
  const first = await start(),
    second = await start()
  try {
    const selectionChanged = vi.fn()
    const stop = first.selection.subscribe(selectionChanged)
    selectionChanged.mockClear()
    first.send({
      type: 'Toggle default plane visibility',
      planeKey: 'xy',
      planeId: 'first',
    })
    expect(first.visibility.peek().xy).toBe(true)
    expect(second.visibility.peek().xy).toBe(false)
    expect(selectionChanged).not.toHaveBeenCalled()
    stop()
  } finally {
    first.stop()
    second.stop()
  }
})
it('keeps selection local and ignores editor input after the session stops', async () => {
  const first = await start(),
    second = await start()
  try {
    const mirror = {
      type: 'Set selection',
      data: {
        selectionType: 'mirrorCodeMirrorSelections',
        selection: { graphSelections: [], otherSelections: ['x-axis'] },
      },
    } satisfies ModelingMachineEvent
    first.send(mirror)
    expect(first.selection.peek().otherSelections).toEqual(['x-axis'])
    expect(second.selection.peek().otherSelections).toEqual([])
    second.stop()
    second.send(mirror)
    expect(second.selection.peek().otherSelections).toEqual([])
  } finally {
    first.stop()
    second.stop()
  }
})

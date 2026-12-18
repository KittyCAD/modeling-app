import { signal } from '@preact/signals-core'
import type { SketchActivity } from '@src/lib/kcl/machine/sketchActivity'
import { createApplicationActivity } from '@src/lib/zookeeper/applicationActivity'
import { ClientCommandError } from '@src/lib/zookeeper/clientCommands'
import { armSketchStep } from '@src/lib/zookeeper/sketchGuidance'
import { expect, it, vi } from 'vitest'

const entered = { event: 'entered', revision: 1, sketch: 'base' } as const
const drew = {
  event: 'drew',
  revision: 2,
  sketch: 'base',
  shape: 'circle',
} as const
const exited = { event: 'exited', revision: 3, sketch: 'base' } as const
const instruction = 'Start a sketch on the top face.'

function guide() {
  const view = signal<SketchActivity>({
    mode: 'inactive',
    revision: 0,
    recent: [],
  })
  const turn = createApplicationActivity().turn('tutorial', 'step')
  const active = signal(true)
  const resume = vi.fn()
  const arm = (event: string, after: number, minimumRevision = 0) =>
    armSketchStep({ event, after, instruction }, view, turn, {
      minimumRevision,
      isCurrent: () => active.value,
      resume,
    })
  return { view, turn, active, arm, resume }
}

it('ends the response before the user picks a plane and automatically continues once on entry', async () => {
  const { view, turn, arm, resume } = guide()
  expect(arm('entered', 0)).toMatchObject({ armed: true, event: 'entered' })
  turn.sketchStep.peek()?.finish()
  view.value = { ...view.peek(), mode: 'selectingPlane' }
  expect(turn.sketchStep.peek()?.instruction).toBe(instruction)
  expect(resume).not.toHaveBeenCalled()
  view.value = { mode: 'editing', revision: 1, recent: [entered] }
  await Promise.resolve()
  expect(resume).toHaveBeenCalledTimes(1)
  expect(resume.mock.calls[0][0]).toBe('Entered sketch mode')
  expect(turn.sketchStep.peek()).toBeUndefined()
  view.value = { mode: 'editing', revision: 2, recent: [entered, drew] }
  await Promise.resolve()
  expect(resume).toHaveBeenCalledTimes(1)
})

it('catches a quick drawing once the original reply finishes, even if the user has already exited', async () => {
  const { view, turn, arm, resume } = guide()
  view.value = {
    mode: 'inactive',
    revision: 3,
    recent: [entered, drew, exited],
  }
  expect(arm('drew', 1)).toMatchObject({ armed: true })
  expect(resume).not.toHaveBeenCalled()
  turn.sketchStep.peek()?.finish()
  await Promise.resolve()
  expect(resume.mock.calls[0][0]).toBe('Drew a circle')
})

it('remembers the requested step while a long reply is still finishing', async () => {
  const { view, turn, arm, resume } = guide()
  arm('entered', 0)
  view.value = { mode: 'editing', revision: 1, recent: [entered] }
  view.value = {
    mode: 'editing',
    revision: 14,
    recent: [{ ...drew, revision: 14 }],
  }
  turn.sketchStep.peek()?.finish()
  await Promise.resolve()
  expect(resume.mock.calls[0][0]).toBe('Entered sketch mode')
})

it('waits through other changes and never repeats an event from a previous prompt', async () => {
  const { view, turn, arm, resume } = guide()
  view.value = { mode: 'editing', revision: 2, recent: [entered, drew] }
  expect(arm('drew', 1, 2)).toBeInstanceOf(ClientCommandError)
  arm('exited', 2)
  expect(arm('drew', 2)).toBeInstanceOf(ClientCommandError)
  turn.sketchStep.peek()?.finish()
  await Promise.resolve()
  expect(resume).not.toHaveBeenCalled()
  view.value = {
    mode: 'inactive',
    revision: 3,
    recent: [entered, drew, exited],
  }
  await Promise.resolve()
  expect(resume.mock.calls[0][0]).toBe('Exited sketch mode')
})

it.each(['stop', 'change view', 'change during handoff'])(
  'disarms on %s and cannot resume a different conversation',
  async (action) => {
    const { view, turn, active, arm, resume } = guide()
    arm('entered', 0)
    turn.sketchStep.peek()?.finish()
    if (action === 'stop') turn.sketchStep.peek()?.cancel()
    if (action === 'change view') active.value = false
    view.value = { mode: 'editing', revision: 1, recent: [entered] }
    if (action === 'change during handoff') active.value = false
    await Promise.resolve()
    expect(resume).not.toHaveBeenCalled()
    expect(turn.sketchStep.peek()).toBeUndefined()
  }
)

it('rejects unknown events and invalid revisions', () => {
  const { turn, arm } = guide()
  for (const [event, after] of [
    ['move', 0],
    ['entered', -1],
    ['entered', 1],
  ] as const)
    expect(arm(event, after)).toBeInstanceOf(ClientCommandError)
  expect(turn.sketchStep.peek()).toBeUndefined()
})

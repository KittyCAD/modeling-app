import { expect, it, vi } from 'vitest'
import type {
  SessionActions,
  SketchResult,
} from '@src/lib/kcl/modeling/interactionSession'
import { createInteractionSession } from '@src/lib/kcl/modeling/interactionSession'

function setup() {
  const hideGeometry = vi.fn()
  const actions = {
    controls: {
      restoreScene: vi.fn(),
      setPlanes: vi.fn(),
      setPlane: vi.fn(),
      filter: vi.fn(),
      stop: vi.fn(),
      animate: vi.fn(),
      enterSketch: vi.fn(),
      centerOnSelection: vi.fn(),
    },
    hasGeometry: () => true,
    select: vi.fn<SessionActions['select']>((current, data) =>
      data.selectionType === 'mirrorCodeMirrorSelections'
        ? data.selection
        : current
    ),
    sketchTarget: () => 'new',
    beginSketch: vi.fn<SessionActions['beginSketch']>(),
    editSketch: vi.fn(),
    openSketch: vi.fn(),
    exitSketch: vi.fn(),
  } satisfies SessionActions
  const session = createInteractionSession(actions)
  return { session, actions, hideGeometry }
}

it('finishes opening the plane picker before processing a synchronous cancel', () => {
  const { session, actions } = setup()
  session.start()
  actions.controls.setPlanes.mockImplementation((visible: boolean) => {
    if (visible) session.cancel()
  })
  session.enterSketch()
  expect(session.phase.peek()).toBe('idle')
  expect(actions.controls.filter.mock.calls).toEqual([[true], [false]])
  expect(actions.controls.setPlanes).toHaveBeenLastCalledWith(false)
  session.stop()
})

it('waits for a running edit before releasing a view', async () => {
  const { session, hideGeometry } = setup()
  const pending = Promise.withResolvers<undefined>()
  hideGeometry.mockReturnValueOnce(pending.promise)
  session.start()
  void session.perform('editing', hideGeometry)
  const closed = vi.fn()
  const closing = session.settle().then(closed)
  await Promise.resolve()
  expect(closed).not.toHaveBeenCalled()
  expect(session.busy.peek()).toBe(true)
  pending.resolve(undefined)
  await closing
  expect(session.idle.peek()).toBe(true)
  session.stop()
})

it('cancels pending plane selection without disturbing the other view', async () => {
  const { session, actions } = setup()
  const other = setup().session.start()
  const pending = Promise.withResolvers<SketchResult>()
  actions.beginSketch.mockReturnValueOnce(pending.promise)
  session.start()
  try {
    session.select({
      selectionType: 'mirrorCodeMirrorSelections',
      selection: { graphSelections: [], otherSelections: ['x-axis'] },
    })
    session.enterSketch()
    expect(session.pickingPlane.peek()).toBe(true)
    expect(other.pickingPlane.peek()).toBe(false)
    session.choosePlane('xy')
    const [selected, , signal] = actions.beginSketch.mock.calls[0]
    expect(selected.otherSelections).toEqual(['x-axis'])
    expect(other.selection.peek().otherSelections).toEqual([])
    session.cancel()
    expect(signal.aborted).toBe(true)
    other.enterSketch()
    pending.reject(new Error('Late sketch entry'))
    await pending.promise.catch(() => undefined)
    await session.settle()
    expect(session.idle.peek()).toBe(true)
    expect(actions.openSketch).not.toHaveBeenCalled()
    expect(other.pickingPlane.peek()).toBe(true)
  } finally {
    session.stop()
    other.stop()
  }
})

it('discards queued commands when a view closes before starting', async () => {
  const { session, hideGeometry } = setup()
  const pending = session.perform('editing', hideGeometry)
  session.stop()
  await pending
  session.start()
  expect(hideGeometry).not.toHaveBeenCalled()
  expect(session.phase.peek()).toBe('stopped')
})

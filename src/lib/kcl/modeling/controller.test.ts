import { expect, it, vi } from 'vitest'
import {
  createModelingController,
  type ControllerActions,
  type SketchResult,
} from '@src/lib/kcl/modeling/controller'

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
    select: vi.fn<ControllerActions['select']>((current, data) =>
      data.selectionType === 'mirrorCodeMirrorSelections'
        ? data.selection
        : current
    ),
    sketchTarget: () => 'new',
    beginSketch: vi.fn<ControllerActions['beginSketch']>(),
    editSketch: vi.fn(),
    openSketch: vi.fn(),
    exitSketch: vi.fn(),
  } satisfies ControllerActions
  const controller = createModelingController(actions)
  return { controller, actions, hideGeometry }
}

it('finishes opening the plane picker before processing a synchronous cancel', () => {
  const { controller, actions } = setup()
  controller.start()
  actions.controls.setPlanes.mockImplementation((visible: boolean) => {
    if (visible) controller.cancel()
  })
  controller.enterSketch()
  expect(controller.phase.peek()).toBe('idle')
  expect(actions.controls.filter.mock.calls).toEqual([[true], [false]])
  expect(actions.controls.setPlanes).toHaveBeenLastCalledWith(false)
  controller.stop()
})

it('waits for a running edit before releasing a view', async () => {
  const { controller, hideGeometry } = setup()
  const pending = Promise.withResolvers<undefined>()
  hideGeometry.mockReturnValueOnce(pending.promise)
  controller.start()
  void controller.perform('editing', hideGeometry)
  const closed = vi.fn()
  const closing = controller.settle().then(closed)
  await Promise.resolve()
  expect(closed).not.toHaveBeenCalled()
  expect(controller.busy.peek()).toBe(true)
  pending.resolve(undefined)
  await closing
  expect(controller.idle.peek()).toBe(true)
  controller.stop()
})

it('cancels pending plane selection without disturbing the other view', async () => {
  const { controller, actions } = setup()
  const other = setup().controller.start()
  const pending = Promise.withResolvers<SketchResult>()
  actions.beginSketch.mockReturnValueOnce(pending.promise)
  controller.start()
  try {
    controller.select({
      selectionType: 'mirrorCodeMirrorSelections',
      selection: { graphSelections: [], otherSelections: ['x-axis'] },
    })
    controller.enterSketch()
    expect(controller.pickingPlane.peek()).toBe(true)
    expect(other.pickingPlane.peek()).toBe(false)
    controller.choosePlane('xy')
    const [selected, , signal] = actions.beginSketch.mock.calls[0]
    expect(selected.otherSelections).toEqual(['x-axis'])
    expect(other.selection.peek().otherSelections).toEqual([])
    controller.cancel()
    expect(signal.aborted).toBe(true)
    other.enterSketch()
    pending.reject(new Error('Late sketch entry'))
    await pending.promise.catch(() => undefined)
    await controller.settle()
    expect(controller.idle.peek()).toBe(true)
    expect(actions.openSketch).not.toHaveBeenCalled()
    expect(other.pickingPlane.peek()).toBe(true)
  } finally {
    controller.stop()
    other.stop()
  }
})

it('discards queued commands when a view closes before starting', async () => {
  const { controller, hideGeometry } = setup()
  const pending = controller.perform('editing', hideGeometry)
  controller.stop()
  await pending
  controller.start()
  expect(hideGeometry).not.toHaveBeenCalled()
  expect(controller.phase.peek()).toBe('stopped')
})

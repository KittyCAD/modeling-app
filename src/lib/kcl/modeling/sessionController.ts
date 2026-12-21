import { reportRejection } from '@src/lib/trap'
import {
  exportModel,
  type ExportSource,
} from '@src/lib/kcl/modeling/outputCommands'
import type { SketchDocument } from '@src/lib/kcl/sketch/document'
import { batch } from '@preact/signals-core'
import { sceneControls } from '@src/lib/kcl/scene/controls'
import { startSketchSession } from '@src/lib/kcl/sketch/session'
import {
  createModelingController,
  isModelingIdle,
  isSketchTransition,
  inSketch,
  type ModelingPhase,
  type ModelingServices,
  type ControllerEvent,
} from '@src/lib/kcl/modeling/controller'
import { beginSketch, editSketch } from '@src/lib/kcl/modeling/sketchLifecycle'
import type { ModelingMachineInput } from '@src/machines/modelingSharedTypes'

/** Keep native publication and project storage outside the controller. */
export type ModelingSessionInput = ModelingMachineInput & {
  sketchDocument: SketchDocument
  output: ExportSource
}

/** One controller per open Area. Async operations and sketch callbacks enqueue
 * their results behind the transition that started them. */
export function createModelingSession(
  { sketchDocument, output, ...input }: ModelingSessionInput,
  overrides: Partial<ModelingServices> = {},
  reportError: (error: unknown) => void = reportRejection
) {
  const services: ModelingServices = {
    beginSketch,
    editSketch,
    controls: sceneControls(input),
    exportModel: (request, signal) =>
      exportModel({ signal, input: { ...request, kclManager: output } }),
    openSketch: (request, finished) =>
      startSketchSession(
        {
          ...request,
          sceneInfra: input.sketchModel.sceneInfra,
          sceneEntitiesManager: input.sketchModel.sceneEntitiesManager,
          rustContext: input.rustContext,
          document: sketchDocument,
        },
        finished
      ),
    ...overrides,
  }

  const {
    start: restore,
    dispatch,
    ...capabilities
  } = createModelingController(input, services, send)
  const { phase } = capabilities
  const pending: Array<ControllerEvent | { type: 'stop' }> = []
  let processing = false
  let started = false
  function send(event: ControllerEvent | { type: 'stop' }) {
    if (phase.peek() === 'stopped') return
    if (!started && event.type === 'stop') pending.length = 0
    pending.push(event)
    if (started || event.type === 'stop') drain()
  }
  // A subscriber may issue a command while signals flush. Complete the
  // current batch for every observer before applying the next command.
  function drain() {
    if (processing) return
    processing = true
    try {
      for (const item of pending) {
        if (phase.peek() === 'stopped') break
        batch(() => dispatch(item))
      }
    } catch (error) {
      batch(() => dispatch({ type: 'stop' }))
      reportError(error)
    } finally {
      pending.length = 0
      processing = false
    }
  }
  function start() {
    if (started || phase.peek() === 'stopped') return session
    started = true
    processing = true
    try {
      batch(restore)
    } finally {
      processing = false
    }
    drain()
    return session
  }
  function until(predicate: (phase: ModelingPhase) => boolean) {
    const ready = (current: ModelingPhase) =>
      current === 'stopped' || predicate(current)
    if (ready(phase.peek())) return Promise.resolve()
    return new Promise<void>((resolve) => {
      // subscribe also delivers the current phase synchronously.
      let stop: (() => void) | undefined
      stop = phase.subscribe((current) => {
        if (stop && ready(current)) {
          stop()
          resolve()
        }
      })
    })
  }

  // Normal exit waits for sketch entry. Closing also drains unrelated native
  // operations before the view releases its model.
  async function exitSketch() {
    await until((current) => !isSketchTransition(current))
    if (capabilities.sketching.peek()) send({ type: 'Exit sketch' })
    else if (capabilities.pickingPlane.peek()) send({ type: 'Cancel' })
    else return
    await until(isModelingIdle)
  }
  async function settle() {
    await until(
      (current) =>
        isModelingIdle(current) ||
        current === 'pickingPlane' ||
        inSketch(current)
    )
    await exitSketch()
  }
  const session = {
    exitSketch,
    settle,
    ...capabilities,
    start,
    send,
    stop: () => send({ type: 'stop' }),
    until,
  }
  return session
}
export type ModelingSession = ReturnType<typeof createModelingSession>

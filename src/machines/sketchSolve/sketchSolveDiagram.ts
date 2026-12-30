import type { ActorLogic } from 'xstate'
import {
  initialSketch,
  openSketch,
  handleSketchEvent,
  type SketchSnapshot,
  type SketchSolveInput,
} from '@src/lib/kcl/sketch/controller'
import type { SketchSolveMachineEvent } from '@src/machines/sketchSolve/sketchSolveImpl'

/** Adapter for modelingMachine's existing child snapshot subscriptions. */
export const sketchSolveMachine: ActorLogic<
  SketchSnapshot,
  SketchSolveMachineEvent,
  SketchSolveInput
> = {
  getInitialSnapshot: (_, input) => initialSketch(input),
  getPersistedSnapshot: (snapshot) => snapshot,
  start: (state, { self }) => openSketch(state, self),
  transition: (state, event, { self }) =>
    handleSketchEvent(
      state,
      String(event.type) === 'xstate.stop' ? { type: 'stop' } : event,
      self
    ),
}

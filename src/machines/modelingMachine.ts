import { createActor, type ActorLogic } from 'xstate'
import { sketchSolveMachine } from '@src/machines/sketchSolve/sketchSolveDiagram'
import {
  initialModeling,
  startModeling,
  updateModeling,
  sceneControls,
  type ControllerEvent,
  type ModelingServices,
  type ModelingSnapshot,
} from '@src/lib/kcl/modeling/controller'
import { beginSketch, editSketch } from '@src/lib/kcl/modeling/sketchLifecycle'
import type { ModelingMachineInput } from '@src/machines/modelingSharedTypes'
export type { ModelingMachineEvent } from '@src/lib/kcl/modeling/controller'

/** Bridge the command bar and React subscribers to a per-view modeling controller. */
export function createModelingLogic(overrides: Partial<ModelingServices> = {}) {
  const services: ModelingServices = {
    beginSketch,
    editSketch,
    controls: sceneControls,
    openSketch(input, finished) {
      const child = createActor(sketchSolveMachine, { input })
      const finish = () => finished(child)
      child.subscribe({ complete: finish, error: finish })
      return child.start()
    },
    ...overrides,
  }
  const adapter: ActorLogic<
    ModelingSnapshot,
    ControllerEvent,
    ModelingMachineInput
  > & { id: string } = {
    id: 'Modeling',
    getInitialSnapshot: (_, input) => initialModeling(input),
    getPersistedSnapshot: (state) => state,
    start: (state) => startModeling(state, services),
    transition: (state, event, { self }) =>
      updateModeling(
        state,
        String(event.type) === 'xstate.stop' ? { type: 'stop' } : event,
        (e) => self.send(e),
        services
      ),
  }
  return adapter
}
export const modelingMachine = createModelingLogic()

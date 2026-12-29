import type { ModelingMachineEvent } from '@src/lib/kcl/modeling/interactionSession'
import type { createModelingSession } from '@src/lib/kcl/modeling/sessionController'

/** Pointer input obeys the view's picking guard. Commands target their originating view. */
export interface ModelingController
  extends Pick<
    ReturnType<typeof createModelingSession>,
    'selection' | 'idle' | 'sketching' | 'sketch' | 'activeTool'
  > {
  send: (event: ModelingMachineEvent) => void
  input: (event: ModelingMachineEvent) => void
}

export interface ControllerTarget {
  readonly controller?: ModelingController
}

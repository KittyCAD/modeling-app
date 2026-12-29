import type {
  ModelingMachineInput,
  Store,
  Selections,
} from '@src/machines/modelingSharedTypes'
import type { ModelingMachineEvent } from '@src/lib/kcl/modeling/interactionSession'

/** Dialog arguments read the selected geometry and the document they will edit. */
export type ModelingDialogContext = Pick<
  ModelingMachineInput,
  'fields' | 'results' | 'wasmInstance' | 'canExportSolidWorks'
> & { store: Store; selectionRanges: Selections }
export type ModelingCommands = {
  id: string
  transition: (
    state: never,
    event: ModelingMachineEvent
  ) => { context: ModelingDialogContext; can(event: { type: string }): boolean }
}

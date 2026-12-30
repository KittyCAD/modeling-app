import type {
  ModelingMachineInput,
  Store,
  Selections,
} from '@src/machines/modelingSharedTypes'
import type { ModelingCommand } from '@src/lib/kcl/modeling/commands'

/** Dialog arguments read the selected geometry and the document they will edit. */
export type ModelingDialogContext = Pick<
  ModelingMachineInput,
  'fields' | 'results' | 'wasmInstance' | 'canExportSolidWorks'
> & { store: Store; selectionRanges: Selections }

/** The command bar handles unrelated command sources. Only this snapshot
 * carries a Modeling view's fields, selection and unit preferences. */
export class ModelingDialogSnapshot {
  constructor(
    readonly context: ModelingDialogContext,
    readonly can: (event: { type: string }) => boolean
  ) {}
}

export function modelingContext(snapshot: unknown) {
  return snapshot instanceof ModelingDialogSnapshot
    ? snapshot.context
    : undefined
}

export type ModelingCommands = {
  id: string
  transition: (state: never, event: ModelingCommand) => ModelingDialogSnapshot
}

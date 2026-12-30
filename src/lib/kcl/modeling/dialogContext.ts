import type { CodemodPreview } from '@src/lang/modifyAst/modelingCodemod'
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
> & {
  store: Store
  selectionRanges: Selections
  machineManager: Pick<ModelingMachineInput['machineManager'], 'machines'>
}
// Command arguments share the same signal API across unrelated tools.
// Only a Modeling view provides the fields and selections read by its dialog.
export class ModelingDialogSnapshot implements ModelingDialogContext {
  readonly fields
  readonly results
  readonly wasmInstance
  readonly canExportSolidWorks
  readonly store
  readonly machineManager
  constructor(
    inputs: Omit<ModelingDialogContext, 'selectionRanges'>,
    readonly selectionRanges: Selections
  ) {
    this.fields = inputs.fields
    this.results = inputs.results
    this.wasmInstance = inputs.wasmInstance
    this.canExportSolidWorks = inputs.canExportSolidWorks
    this.store = inputs.store
    this.machineManager = inputs.machineManager
  }
}

export function modelingContext(value: unknown) {
  return value instanceof ModelingDialogSnapshot ? value : undefined
}

export type ModelingCommands = {
  id: string
  event: ModelingCommand
  review: () => CodemodPreview
  context: ModelingDialogContext
}

import { selectionAfterCut } from '@src/lib/kcl/machine/selectionAfterCut'
import type { modelingCommandCodemods } from '@src/lib/commandBarConfigs/modelingCommandCodemods'
import type { ModelingCommandSchema } from '@src/lib/commandBarConfigs/modelingCommandConfig'
import type { Selections } from '@src/machines/modelingSharedTypes'

// The keys are the names of commands that rewrite KCL. Adding a rewrite
// to the table also gives the session a name it can dispatch.
type Edit = keyof typeof modelingCommandCodemods
// These tools can open before the user has supplied arguments.
type OptionalArgs =
  | 'Extrude'
  | 'Sweep'
  | 'Loft'
  | 'Shell'
  | 'Hole'
  | 'Delete Face'
  | 'Revolve'
  | 'Fillet'
  | 'Chamfer'
  | 'Blend'
  | 'Helical Gear'
  | 'Herringbone Gear'
  | 'Spur Gear'
  | 'Ring Gear'

// Keep each command name paired with its own arguments. For example, once
// the caller checks for Extrude, TypeScript knows which fields data can have.
export type GeometryCommand = {
  [Name in Edit]: Name extends OptionalArgs
    ? { type: Name; data?: ModelingCommandSchema[Name] }
    : { type: Name; data: ModelingCommandSchema[Name] }
}[Edit]

/**
 * One request to change the model (Extrude, Hide, Delete selection) or
 * use the current model to produce a file or a print (Export, Make).
 */
export type ModelingCommand =
  | GeometryCommand
  | { type: 'Export'; data: ModelingCommandSchema['Export'] }
  | { type: 'Make'; data: ModelingCommandSchema['Make'] }
  | { type: 'Hide'; data: { objects: Selections } }
  | {
      type: 'Delete selection'
      data?: ModelingCommandSchema['Delete selection']
    }

/**
 * How one Modeling view decides which commands it can run and what each
 * command will do. For example, picking a face changes the selection.
 * Pressing Delete asks the view to act on that selection.
 */
export interface ModelingCommands {
  /** Does this event name a command? A face pick goes to the selection handler. */
  accepts(event: { type: string }): event is ModelingCommand
  /** Is it available now? Delete needs selected geometry and a closed dialog. */
  can(type: string, selection: Selections): boolean
  /**
   * Capture the inputs before work starts. Delete uses the selection at
   * this point, even if the user clicks another face while the edit runs.
   * The session enters the returned phase before calling run.
   */
  prepare(
    command: ModelingCommand,
    selection: Selections
  ): {
    phase: 'editing' | 'output'
    afterSuccess?(current: Selections): Selections
    run(signal: AbortSignal): Promise<unknown>
  }
}

/**
 * Bind the session to the operations provided by its view. The session
 * reports edit failures. Export and Make handle their own errors, so the
 * session skips the second notification while in the output phase.
 */
export function modelingCommands(actions: {
  canExport(): boolean
  isCommandOpen(): boolean
  isCodemod(type: string): boolean
  applyCodemod(event: GeometryCommand): Promise<unknown>
  exportModel(
    event: Extract<ModelingCommand, { type: 'Export' }>,
    signal: AbortSignal
  ): Promise<unknown>
  makeModel(
    data: ModelingCommandSchema['Make'],
    signal: AbortSignal
  ): Promise<unknown>
  hideGeometry(objects: Selections): Promise<unknown>
  deleteSelection(selection: Selections): Promise<unknown>
}): ModelingCommands {
  function isGeometry(event: { type: string }): event is GeometryCommand {
    return actions.isCodemod(event.type)
  }
  return {
    accepts(event): event is ModelingCommand {
      return (
        event.type === 'Export' ||
        event.type === 'Make' ||
        event.type === 'Hide' ||
        event.type === 'Delete selection' ||
        isGeometry(event)
      )
    },
    can(type, selection) {
      switch (type) {
        case 'Export':
        case 'Make':
          return actions.canExport()
        case 'Delete selection':
          return (
            !actions.isCommandOpen() && selection.graphSelections.length > 0
          )
        case 'Hide':
          return true
        default:
          return actions.isCodemod(type)
      }
    },
    prepare(event, selection) {
      if (isGeometry(event))
        return {
          phase: 'editing',
          run: () => actions.applyCodemod(event),
          afterSuccess: (current) =>
            selectionAfterCut(event, selection, current),
        }
      switch (event.type) {
        case 'Export':
          return {
            phase: 'output',
            run: (signal) => actions.exportModel(event, signal),
          }
        case 'Make':
          return {
            phase: 'output',
            run: (signal) => actions.makeModel(event.data, signal),
          }
        case 'Hide':
          return {
            phase: 'editing',
            run: () => actions.hideGeometry(event.data.objects),
          }
        case 'Delete selection':
          return {
            phase: 'editing',
            run: () => actions.deleteSelection(selection),
          }
      }
    },
  }
}

import type { modelingCommandCodemods } from '@src/lib/commandBarConfigs/modelingCommandCodemods'
import type { ModelingCommandSchema } from '@src/lib/commandBarConfigs/modelingCommandConfig'
import type { Selections } from '@src/machines/modelingSharedTypes'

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
type GeometryCommand = {
  [Name in Edit]: Name extends OptionalArgs
    ? { type: Name; data?: ModelingCommandSchema[Name] }
    : { type: Name; data: ModelingCommandSchema[Name] }
}[Edit]

export type ModelingCommand =
  | GeometryCommand
  | { type: 'Export'; data: ModelingCommandSchema['Export'] }
  | { type: 'Make'; data: ModelingCommandSchema['Make'] }
  | { type: 'Hide'; data: { objects: Selections } }
  | {
      type: 'Delete selection'
      data?: ModelingCommandSchema['Delete selection']
    }

/** The session schedules one job. Output commands report their own errors. */
export interface ModelingCommands {
  accepts(event: { type: string }): event is ModelingCommand
  can(type: string, selection: Selections): boolean
  prepare(
    command: ModelingCommand,
    selection: Selections
  ): {
    phase: 'editing' | 'output'
    run(signal: AbortSignal): Promise<unknown>
  }
}

export function modelingCommands(actions: {
  canExport(): boolean
  isCommandOpen(): boolean
  isCodemod(type: string): boolean
  applyCodemod(event: GeometryCommand): Promise<unknown>
  exportModel(
    event: Extract<ModelingCommand, { type: 'Export' }>,
    signal: AbortSignal
  ): Promise<unknown>
  makeModel(data: ModelingCommandSchema['Make']): Promise<unknown>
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
        return { phase: 'editing', run: () => actions.applyCodemod(event) }
      switch (event.type) {
        case 'Export':
          return {
            phase: 'output',
            run: (signal) => actions.exportModel(event, signal),
          }
        case 'Make':
          return { phase: 'output', run: () => actions.makeModel(event.data) }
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

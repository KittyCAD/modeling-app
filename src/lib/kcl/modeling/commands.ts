import type { modelingCommandCodemods } from '@src/lib/commandBarConfigs/modelingCommandCodemods'
import type { ModelingCommandSchema } from '@src/lib/commandBarConfigs/modelingCommandConfig'
import type { Selections } from '@src/machines/modelingSharedTypes'

// The dialog and the KCL rewrite must agree on the command name.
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
 * A submitted dialog pairs the command name with the arguments the user
 * reviewed. Pointer picks and tool gestures stay with the view or sketch.
 */
export type ModelingCommand =
  | GeometryCommand
  | { type: 'Enter sketch'; data?: { forceNewSketch?: boolean } }
  | { type: 'Export'; data: ModelingCommandSchema['Export'] }
  | { type: 'Make'; data: ModelingCommandSchema['Make'] }
  | { type: 'Hide'; data: { objects: Selections } }
  | {
      type: 'Delete selection'
      data?: ModelingCommandSchema['Delete selection']
    }

import type {
  ApplicationAutomation,
  ClientCommandDefinition,
  ClientCommandError,
  ClientCommandTransport,
} from '@src/lib/clientCommands/transport'
import type { EditorAreaGroup } from '@src/lib/editors/registry/contract'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import { Facet, service } from 'plankton'

export interface ProjectClientCommands {
  connect: (context: {
    automation?: ApplicationAutomation
    opening: OpenProjectSession
    activeGroup?: () => EditorAreaGroup | undefined
    isCurrent: () => boolean
    getApiToken: () => string
    confirm: (message: string) => boolean
  }) => ClientCommandTransport
}

export const projectClientCommandsService = service<ProjectClientCommands>(
  'clientCommands.projectClientCommands'
)

/** Lookups can return reference data during editing. Only the caller may
 * present the result, after checking the active turn and user permissions. */
export type AreaLookup = {
  command: ClientCommandDefinition
  instructions: string
  lookup: (args: Record<string, unknown>) => Promise<
    | ClientCommandError
    | {
        result: Record<string, unknown>
        display: { area_id: string; action: string; value: string }
      }
  >
}

export const areaLookupsFacet = new Facet<AreaLookup, readonly AreaLookup[]>(
  'clientCommands.areaLookups',
  (lookups) => lookups
)

/** A server request may act only for the project and reply that received it. */
export type TurnCommand = {
  available?: (opening: OpenProjectSession) => boolean
  command: ClientCommandDefinition
  execute(input: {
    opening: OpenProjectSession
    turn: AbortSignal
    projectId: string
    requestId: string
    args: Record<string, unknown>
    isCurrent: () => boolean
    confirm: (message: string) => boolean
    getApiToken: () => string
  }): Promise<unknown>
}
export const turnCommandsFacet = new Facet<TurnCommand, readonly TurnCommand[]>(
  'clientCommands.turn',
  (items) => items
)

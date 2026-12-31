import type { Registry } from 'plankton'
import { paletteOptions } from '@src/components/CommandBar/commandSearchVisibility'
import type { Command } from '@src/lib/commandTypes'
import {
  commandKey,
  commandScopesFacet,
  commandScopeService,
  contextualCommandsService,
  getCommandPaletteScopes,
  getEffectiveCommandScopeSet,
} from '@src/registry/contracts/commands'
function canRunCommand(command: Command) {
  return (
    !command.disabled &&
    (command.machineActor?.getSnapshot().can({ type: command.name }) ?? true)
  )
}

/** Keep view commands available when focus moves from the canvas into a Composer. */
export function paletteCommands(
  registry: Registry,
  registered: readonly Command[]
) {
  const ids = registry.optional(commandScopeService)?.getCurrentScopes() ?? []
  const contextual = registry.optional(contextualCommandsService)
  const source = contextual?.active.value ?? contextual?.paletteFallback.value
  const scopes = getEffectiveCommandScopeSet(
    getCommandPaletteScopes([...ids, ...(source?.scopes.value ?? [])]),
    registry.observe(commandScopesFacet).value
  )
  const all = [...registered, ...(source?.commands.value ?? [])]
  const unique = new Map(all.map((command) => [commandKey(command), command]))
  return paletteOptions([...unique.values()].filter(canRunCommand), scopes)
}

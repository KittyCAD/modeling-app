import type { Command } from '@src/lib/commandTypes'
import { isDesktop } from '@src/lib/isDesktop'
import {
  CODE_EDITOR_FOCUSED_COMMAND_SCOPE,
  type CommandScope,
  getEffectiveCommandScopeSet,
  MODE_MODELING_COMMAND_SCOPE,
} from '@src/registry/contracts/commands'

export function getSearchScopes(
  active: readonly string[],
  registered: readonly CommandScope[]
) {
  const scopes = getEffectiveCommandScopeSet(active, registered)
  // Code wins for typing shortcuts. In search, also show commands from
  // the Modeling view that offered them when the palette opened.
  if (
    scopes.has(CODE_EDITOR_FOCUSED_COMMAND_SCOPE) &&
    active.includes(MODE_MODELING_COMMAND_SCOPE)
  ) {
    scopes.add(MODE_MODELING_COMMAND_SCOPE)
  }
  return scopes
}

export function isCommandVisibleInSearch(
  command: Command,
  desktop = isDesktop()
) {
  if (command.hideFromSearch === true) return false
  if (command.hide === 'both') return false
  if (command.hide === 'desktop' && desktop) return false
  if (command.hide === 'web' && !desktop) return false
  return true
}

import type { Command } from '@src/lib/commandTypes'
import { isCommandSearchable } from '@src/registry/contracts/commands'
import { isDesktop } from '@src/lib/isDesktop'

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

export function paletteOptions(
  commands: readonly Command[],
  scopes: ReadonlySet<string>
) {
  const options = commands.filter(
    (command) =>
      isCommandVisibleInSearch(command) && isCommandSearchable(command, scopes)
  )
  // The file action also works outside Modeling. Only suppress it when
  // the focused pane offers its own usable Reset view.
  if (
    !options.some(
      (command) => command.id === 'kcl.camera.reset' && !command.disabled
    )
  )
    return options
  return options.filter((command) => command.id !== 'zds.view.reset')
}

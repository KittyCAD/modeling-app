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
  const canReset = options.some(
    (command) => command.id === 'kcl.camera.reset' && !command.disabled
  )
  // With no selection the pane deliberately disables Center. Keep that
  // state instead of offering the file action, which centers on the origin.
  const hasCenter = options.some(
    (command) => command.id === 'kcl.camera.center'
  )
  return options.filter(({ id }) => {
    if (id === 'zds.view.reset') return !canReset
    if (id === 'zds.modeling.centerCameraOnSelection') return !hasCenter
    return true
  })
}

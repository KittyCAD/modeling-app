import { service } from 'plankton'

/** A shell can handle the palette shortcut while it has a command entry surface. */
export const commandLauncherService = service<{ open(): boolean }>(
  'command-launcher'
)

const SETTINGS = '/settings'
const HOME = '/home'
const LIBRARY = '/library'

export const PATHS = {
  INDEX: '/',
  HOME,
  LIBRARY,
  FILE: '/file',
  // Experimental directory and cloud-project shells use separate namespaces.
  LOCAL: '/local',
  PROJECT: '/project',
  SETTINGS,
  SETTINGS_USER: `${SETTINGS}?tab=user` as const,
  SETTINGS_PROJECT: `${SETTINGS}?tab=project` as const,
  SETTINGS_KEYBINDINGS: `${SETTINGS}?tab=keybindings` as const,
  HOME_SETTINGS: `${HOME}${SETTINGS}` as const,
  SIGN_IN: '/signin',
  ONBOARDING: '/onboarding',
  TELEMETRY: '/telemetry',
} as const

/** Dialog tabs change independently of the query options that selected the project. */
export function getDialogPath(
  basePath: string,
  dialog: typeof PATHS.SETTINGS | typeof PATHS.TELEMETRY,
  search: string,
  tab?: 'user' | 'project' | 'keybindings' | 'plugins'
) {
  const query = new URLSearchParams(search)
  query.delete('tab')
  if (tab) query.set('tab', tab)
  const suffix = query.toString()
  const prefix = basePath === PATHS.INDEX ? '' : basePath
  return `${prefix}${dialog}${suffix ? `?${suffix}` : ''}`
}

/** Closing a dialog removes its tab while retaining the project's other query options. */
export function getDialogReturnPath(
  pathname: string,
  dialog: typeof PATHS.SETTINGS | typeof PATHS.TELEMETRY,
  search: string
) {
  const basePath = pathname.endsWith(dialog)
    ? pathname.slice(0, -dialog.length)
    : pathname
  const query = new URLSearchParams(search)
  query.delete('tab')
  const suffix = query.toString()
  return `${basePath}${suffix ? `?${suffix}` : ''}`
}

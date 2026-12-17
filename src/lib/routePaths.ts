const SETTINGS = '/settings'
const HOME = '/home'
const LIBRARY = '/library'

export const PATHS = {
  INDEX: '/',
  HOME,
  LIBRARY,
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

/**
 * Build a Settings or Telemetry URL. Replace or remove `tab`, preserving the
 * other query parameters supplied in `search`.
 */
export function buildDialogUrl(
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

/** Build the return URL by removing the dialog's path suffix and `tab`, preserving other query parameters. */
export function buildDialogReturnUrl(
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

/** A cloud mount is internal to the filesystem. Only the API ID goes in a shared URL. */
export function projectRoute(root: string) {
  const cloud = root
    .replaceAll('\\', '/')
    .match(/^(?:[A-Za-z]:)?\/__zoo_cloud__\/([^/]+)(?:\/|$)/)
  return cloud
    ? PATHS.PROJECT + '/' + encodeURIComponent(cloud[1])
    : PATHS.LOCAL + '/' + encodeURIComponent(root)
}

/** Use when a command returns the entrypoint instead of the project directory. */
export function projectRouteFromFile(file: string) {
  const separator = Math.max(file.lastIndexOf('/'), file.lastIndexOf('\\'))
  const root = file.slice(0, separator)
  return projectRoute(
    /^[a-z]:$/i.test(root) ? file.slice(0, separator + 1) : root || '/'
  )
}

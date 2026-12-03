import makeUrlPathRelative from '@src/lib/makeUrlPathRelative'
import { PATHS, webSafeJoin } from '@src/lib/paths'

export function getSettingsPath(
  pathname: string,
  activeFileRoutePath?: string
) {
  const routePath =
    !pathname.includes(PATHS.SETTINGS) &&
    pathname.includes(PATHS.FILE) &&
    activeFileRoutePath
      ? activeFileRoutePath
      : pathname
  const settingsPath = pathname.includes(PATHS.SETTINGS)
    ? pathname
    : webSafeJoin([routePath, makeUrlPathRelative(PATHS.SETTINGS)])
  return `${settingsPath}${routePath.includes(PATHS.FILE) ? '?tab=project' : ''}`
}

import { buildDialogUrl, PATHS } from '@src/lib/routePaths'

export function userSettingHref(
  location: { pathname: string; search: string },
  field: string
) {
  const { pathname, search } = location
  const base = pathname.endsWith(PATHS.SETTINGS)
    ? pathname.slice(0, -PATHS.SETTINGS.length)
    : pathname
  return (
    buildDialogUrl(base, PATHS.SETTINGS, search, 'user') +
    '#' +
    encodeURIComponent(field)
  )
}

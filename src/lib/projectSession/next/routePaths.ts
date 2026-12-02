import { PATHS } from '@src/lib/routePaths'
import { matchPath } from 'react-router-dom'

/** Keep dialog and command destinations within the cloud/local opening shown by the router. */
export function getProjectShellBasePath(pathname: string): string | undefined {
  for (const pattern of [`${PATHS.PROJECT}/:id`, `${PATHS.LOCAL}/:path`]) {
    const match = matchPath({ path: pattern, end: false }, pathname)
    if (match) return match.pathnameBase
  }
}

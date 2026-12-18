import { matchPath } from 'react-router-dom'
import type { ShouldRevalidateFunction } from 'react-router-dom'

/** Dialog routes own their tabs and anchors, not the project session. */
export function createProjectRouteRevalidation(
  projectRoutePath: string,
  dialogPaths: string | readonly string[],
  identityParam = 'id'
): ShouldRevalidateFunction {
  const dialogRoutePaths = (
    typeof dialogPaths === 'string' ? [dialogPaths] : dialogPaths
  ).map((path) => `${projectRoutePath}${path}`)
  return ({
    currentUrl,
    nextUrl,
    currentParams,
    nextParams,
    formMethod,
    formAction,
    actionStatus,
    actionResult,
    defaultShouldRevalidate,
  }) => {
    // Same-URL navigation includes explicit refresh/revalidation. Submissions
    // and action results retain the router's data-refresh semantics as well.
    if (
      currentUrl.href === nextUrl.href ||
      currentUrl.origin !== nextUrl.origin ||
      formMethod !== undefined ||
      formAction !== undefined ||
      actionStatus !== undefined ||
      actionResult !== undefined ||
      currentParams[identityParam] === undefined ||
      currentParams[identityParam] !== nextParams[identityParam]
    )
      return defaultShouldRevalidate

    const currentDialog = dialogRoutePaths.some((path) =>
      matchPath(path, currentUrl.pathname)
    )
    const nextDialog = dialogRoutePaths.some((path) =>
      matchPath(path, nextUrl.pathname)
    )
    if (
      !(currentDialog || nextDialog) ||
      !(currentDialog || matchPath(projectRoutePath, currentUrl.pathname)) ||
      !(nextDialog || matchPath(projectRoutePath, nextUrl.pathname))
    )
      return defaultShouldRevalidate

    const currentIntent = new URLSearchParams(currentUrl.search)
    const nextIntent = new URLSearchParams(nextUrl.search)
    currentIntent.delete('tab')
    nextIntent.delete('tab')
    currentIntent.sort()
    nextIntent.sort()
    if (currentIntent.toString() !== nextIntent.toString())
      return defaultShouldRevalidate

    return false
  }
}

import { buildDialogUrl, PATHS, projectRoute } from '@src/lib/routePaths'
import type { RouterRegistryService } from '@src/registry/contracts/router'
import type { ProjectAddress } from '@src/lib/projectSession/address'
import {
  ASK_TO_OPEN_QUERY_PARAM,
  PROJECT_ID_QUERY_PARAM,
} from '@src/lib/constants'

/** Temporary projection of the router entry while the shell still publishes through React Router.
 * Match the resource first. A library can itself be called "settings".
 */
export function shellAddress(pathname: string) {
  if (pathname === PATHS.SETTINGS) return { base: '/', dialog: PATHS.SETTINGS }
  const match =
    /^(\/home|\/(project|local|library)\/([^/]+))(\/(?:settings|telemetry))?\/?$/.exec(
      pathname
    )
  const kind = match?.[2] ?? (match ? 'home' : undefined)
  const id = match?.[3]
  return {
    base: match?.[1] ?? pathname,
    dialog: match?.[4],
    kind,
    id,
    project: kind === 'project' || kind === 'local',
    libraryId: kind === 'library' ? id : undefined,
    cloudId: kind === 'project' ? id : undefined,
  }
}

export function selectedShell(
  router?: Pick<RouterRegistryService, 'location'>
) {
  if (router) return shellAddress(router.location.value.pathname)
}

export function openTelemetry(router: RouterRegistryService) {
  const { pathname, search } = router.location.peek()
  const { base } = shellAddress(pathname)
  const destination = buildDialogUrl(base, PATHS.TELEMETRY, search)
  if (destination !== pathname + search) return router.navigate(destination)
}

/** Retire share-link instructions in the same navigation that opens their file. */
export function openProjectFile(
  router: RouterRegistryService,
  address: ProjectAddress,
  file?: string,
  subRoute = ''
) {
  const params = new URLSearchParams(router.location.peek().search)
  params.delete('file')
  if (file) params.set('file', file)
  params.delete(ASK_TO_OPEN_QUERY_PARAM)
  params.delete(PROJECT_ID_QUERY_PARAM)
  return router.navigate(
    projectRoute(address) +
      subRoute +
      (params.size ? '?' + params.toString() : '')
  )
}

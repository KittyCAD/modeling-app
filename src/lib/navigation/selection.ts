import {
  dialogs,
  activeDialog,
  buildDialogUrl,
  projectRoute,
} from '@src/lib/routePaths'
import type { Entry } from '@src/lib/navigation/entry'
import type { RouterRegistryService } from '@src/lib/navigation/registry/contract'
import type { ProjectAddress } from '@src/lib/projectSession/address'
import {
  ASK_TO_OPEN_QUERY_PARAM,
  PROJECT_ID_QUERY_PARAM,
} from '@src/lib/constants'

export function shellAddress(pathname: string, search = '') {
  const match = /^(\/home|\/(project|local|library)\/([^/]+))\/?$/.exec(
    pathname
  )
  const kind = match?.[2] ?? (match ? 'home' : undefined)
  const id = match?.[3]
  return {
    base: match?.[1] ?? pathname,
    dialog: activeDialog(search),
    kind,
    id,
    project: kind === 'project' || kind === 'local',
    libraryId: kind === 'library' ? id : undefined,
    cloudId: kind === 'project' ? id : undefined,
  }
}

/** In-memory feature inputs, including commands that must never enter browser history. */
export function selectionFor({ pathname, search, hash, state, key }: Entry) {
  return {
    shell: shellAddress(pathname, search),
    key,
    state,
    options: [...new URLSearchParams(search)],
    anchor: hash?.slice(1),
  }
}
export type Selection = ReturnType<typeof selectionFor>

/** Compose an internal destination for workspace and dialog publishers. */
export function selectionEntry({
  shell,
  options,
  key,
  state,
  anchor,
}: Selection): Entry {
  const query = new URLSearchParams(options).toString()
  return {
    pathname: shell.base,
    search: query ? '?' + query : '',
    hash: anchor ? '#' + anchor : '',
    key,
    state,
  }
}

export function selectedShell(
  router?: Pick<RouterRegistryService, 'selection'>
) {
  return router?.selection.value.shell
}

export function openTelemetry(router: RouterRegistryService) {
  const { pathname, search } = selectionEntry(router.selection.peek())
  const { base } = shellAddress(pathname)
  const destination = buildDialogUrl(base, dialogs.telemetry, search)
  if (destination !== pathname + search) return router.navigate(destination)
}

/** Retire share-link instructions in the same navigation that opens their file. */
export function openProjectFile(
  router: RouterRegistryService,
  address: ProjectAddress,
  file?: string,
  subRoute = ''
) {
  const params = new URLSearchParams(router.selection.peek().options)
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

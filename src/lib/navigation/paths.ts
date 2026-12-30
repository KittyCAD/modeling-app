import { AQUARIUM_VERSION, PROJECT_ID_QUERY_PARAM } from '@src/lib/constants'
import type { ProjectAddress } from '@src/lib/projectSession/address'
const HOME = '/home'

export const PATHS = {
  INDEX: '/',
  HOME,
  LOCAL: '/local',
  PROJECT: '/project',
  SIGN_IN: '/signin',
} as const

// Dialogs are selections over the current resource. Only legacy bookmarks have a suffix.
export const dialogs = { settings: 'settings', telemetry: 'telemetry' } as const
export type Dialog = (typeof dialogs)[keyof typeof dialogs]

export function activeDialog(search: string) {
  const params = new URLSearchParams(search)
  return Object.values(dialogs).find((key) => params.getAll(key).length === 1)
}

export function buildDialogUrl(
  base: string,
  dialog: Dialog,
  search: string,
  value = ''
) {
  const params = new URLSearchParams(search)
  for (const key of Object.values(dialogs)) params.delete(key)
  params.set(dialog, value)
  return base + '?' + params.toString()
}

export function buildDialogReturnUrl(
  base: string,
  dialog: Dialog,
  search: string
) {
  const params = new URLSearchParams(search)
  params.delete(dialog)
  return base + (params.size ? '?' + params.toString() : '')
}

export function readBookmark<T extends { pathname: string; search: string }>(
  input: T
): T {
  const match =
    /^(\/home|\/(?:project|local|library)\/[^/]+)?\/(settings|telemetry)\/?$/.exec(
      input.pathname
    )
  const pathname = match ? (match[1] ?? HOME) : input.pathname
  const library = /^\/library\/([^/]+)\/?$/.exec(pathname)
  const params = new URLSearchParams(input.search)
  const hadDesktopPrompt = params.has('ask-open-desktop')
  params.delete('ask-open-desktop')
  const projectId = params.get(PROJECT_ID_QUERY_PARAM)
  if (projectId && [PATHS.INDEX, HOME, `${HOME}/`].includes(pathname)) {
    params.delete(PROJECT_ID_QUERY_PARAM)
    params.set('version', AQUARIUM_VERSION)
    return {
      ...input,
      pathname: projectRoute({ type: 'cloud', projectId }),
      search: '?' + params.toString(),
    }
  }
  // Shared job links used to include the source project's identity. Resolve
  // the job before trying to open a project the recipient may not have.
  const job =
    /^\/project\/[^/]+\/?$/.test(pathname) &&
    params.get('workspace') === 'manufacture' &&
    params.has('job')
  if (!match && !library && !job && !hadDesktopPrompt) return input
  if (job) {
    params.delete('file')
    params.delete('version')
  }
  if (library) {
    try {
      params.set('library', decodeURIComponent(library[1]))
    } catch {
      params.set('library', '')
    }
    if (params.get('workspace') === 'home') params.delete('workspace')
  }
  if (match) {
    const tab = params.get('tab') ?? ''
    params.delete('tab')
    params.set(match[2], match[2] === 'settings' ? tab : '')
  }
  return {
    ...input,
    pathname: library || job ? HOME : pathname,
    search: params.size ? '?' + params.toString() : '',
  }
}

export function projectRoute(address: ProjectAddress) {
  return address.type === 'cloud'
    ? PATHS.PROJECT + '/' + encodeURIComponent(address.projectId)
    : PATHS.LOCAL + '/' + encodeURIComponent(address.path)
}

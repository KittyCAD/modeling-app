import type { ProjectAddress } from '@src/lib/projectSession/address'
const HOME = '/home'
const LIBRARY = '/library'

export const PATHS = {
  INDEX: '/',
  HOME,
  LIBRARY,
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
  if (!match) return input
  const params = new URLSearchParams(input.search)
  const tab = params.get('tab') ?? ''
  params.delete('tab')
  params.set(match[2], match[2] === 'settings' ? tab : '')
  return {
    ...input,
    pathname: match[1] ?? HOME,
    search: '?' + params.toString(),
  }
}

export function projectRoute(address: ProjectAddress) {
  return address.type === 'cloud'
    ? PATHS.PROJECT + '/' + encodeURIComponent(address.projectId)
    : PATHS.LOCAL + '/' + encodeURIComponent(address.path)
}

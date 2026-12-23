import { expect, it } from 'vitest'
import { authEntry } from '@src/lib/auth/navigation'
import {
  desktopLaunchPath,
  entryAddress,
  getDesktopHandoffUrl,
} from '@src/lib/navigation/desktop'
import { readLaunch } from '@src/lib/navigation/launch'
import { shellAddress } from '@src/lib/navigation/selection'

const origin = 'https://app.zoo.dev'
const project =
  '/project/part/settings?file=a%2Bb.kcl&version=ab-3&tab=user#workspaces'

it.each([
  project,
  '/local/%2Fwork%2F100%25?file=a%23b.kcl',
  '/?create-file&code=YQ%3D%3D&name=%E2%9C%93',
])(
  'round trips %s through the desktop protocol without decoding its payload',
  (path) => {
    const web = new URL(path, origin)
    const hash = desktopLaunchPath(getDesktopHandoffUrl(web))
    expect(hash).toBe(path)
    const desktop = new URL('file:///studio/index.html#' + hash)
    expect(entryAddress(desktop, true)).toEqual(entryAddress(web, false))
  }
)
it('keeps web fragments separate from desktop routing', () => {
  const web = new URL('/home?pool=one#/signin?pool=two', origin)
  expect(entryAddress(web, false)).toEqual({
    pathname: '/home',
    search: '?pool=one',
    hash: '#/signin?pool=two',
  })
  expect(desktopLaunchPath('/work/part.kcl')).toBeUndefined()
})

it.each([origin, 'null'])(
  'returns to the file and Settings section after sign-in at %s',
  (site) => {
    const start = new URL(project, origin)
    start.searchParams.set('immediate-sign-in-if-necessary', 'true')
    start.searchParams.set('vercel-playwright-token', 'private')
    const entry = authEntry(start, site)
    expect(entry.immediate).toBe(true)
    expect(entry.callback).toBe((site === 'null' ? '' : site) + project)
    const signIn = new URL('/signin', origin)
    signIn.searchParams.set('callbackUrl', entry.callback)
    expect(authEntry(signIn, site).returnTo).toBe(project)
  }
)

it.each([
  'https://elsewhere.example/home',
  origin + '//elsewhere.example',
  origin + '/signin',
  '//elsewhere.example',
  'bad input',
])('ignores an invalid or recursive callback %s', (callback) => {
  const signIn = new URL('/signin?allow-mobile', origin)
  signIn.searchParams.set('callbackUrl', callback)
  expect(authEntry(signIn, origin)).toMatchObject({
    returnTo: '/?allow-mobile=',
    allowMobile: true,
  })
})

it('waits for the chooser and consumes the import before the prompt', () => {
  const search =
    '?ask-open-desktop&project-id=123&ttc-prompt=hello&pool=a&pool=b'
  expect(readLaunch(search, false)).toBeUndefined()
  const request = readLaunch(search, true)
  expect(request).toMatchObject({ kind: 'project', projectId: '123' })
  expect(readLaunch(request?.rest ?? '', true)).toEqual({
    kind: 'prompt',
    prompt: 'hello',
    rest: 'ask-open-desktop=&pool=a&pool=b',
  })
})
it('separates command arguments from routing and auth fields', () => {
  const request = readLaunch(
    '?cmd=set-layout&groupId=application&layoutId=ttc&label=100%25&file=a.kcl&vercel-playwright-token=private&workspace=design',
    false
  )
  expect(request).toEqual({
    kind: 'command',
    name: 'set-layout',
    groupId: 'application',
    argDefaultValues: { layoutId: 'ttc', label: '100%' },
    rest: 'file=a.kcl&vercel-playwright-token=private&workspace=design',
  })
})
it('rejects unreadable shared code without losing unrelated parameters', () => {
  expect(readLaunch('?create-file&code=%25&name=x&pool=abc', false)).toEqual({
    kind: 'invalid',
    rest: 'pool=abc',
  })
})
it('recognizes a library named settings underneath a nested dialog', () => {
  expect(shellAddress('/library/settings')).toMatchObject({
    libraryId: 'settings',
    dialog: undefined,
  })
  expect(shellAddress('/library/settings', '?settings=user')).toMatchObject({
    libraryId: 'settings',
    dialog: 'settings',
  })
})

import { testLaunches } from '@src/test-setup/launch'
import { commandLaunch } from '@src/lib/commandBar/registry/launch'
import { fileLaunch } from '@src/lib/projectSession/registry/launch'
import { promptLaunch } from '@src/lib/zookeeper/registry/launch'
import { describe, expect, it } from 'vitest'
import { authEntry } from '@src/lib/auth/navigation'
import {
  desktopLaunchPath,
  entryAddress,
  getDesktopHandoffUrl,
} from '@src/lib/navigation/desktop'
import { readLaunch } from '@src/lib/navigation/launch'
import { readBookmark } from '@src/lib/navigation/paths'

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

it.each(['/', '/home'])(
  'opens a legacy Aquarium link from %s as a publication',
  (pathname) => {
    expect(
      readBookmark({
        pathname,
        search: '?project-id=123&ask-open-desktop=true&file=plate.kcl',
      })
    ).toEqual({
      pathname: '/project/123',
      search: '?file=plate.kcl&version=published',
    })
  }
)

it('waits for the chooser and consumes the import before the prompt', () => {
  const search =
    '?ask-open-desktop&create-file&code=YQ%3D%3D&ttc-prompt=hello&pool=a&pool=b'
  expect(readLaunch(search, false, testLaunches, [])).toBeUndefined()
  const request = readLaunch(search, true, testLaunches, [])!
  expect(request.owner).toBe(fileLaunch)
  expect(fileLaunch.decode(request.params)).toEqual({ kind: 'file', code: 'a' })
  const next = readLaunch(request.rest, true, testLaunches, [])!
  expect(next.owner).toBe(promptLaunch)
  expect(promptLaunch.decode(next.params)).toEqual({ prompt: 'hello' })
  expect(next.rest).toBe('ask-open-desktop=&pool=a&pool=b')
})
it('separates command arguments from routing and auth fields', () => {
  const request = readLaunch(
    '?cmd=set-layout&groupId=application&layoutId=ttc&label=100%25&file=a.kcl&vercel-playwright-token=private&workspace=design',
    false,
    testLaunches,
    []
  )!
  expect(request.owner).toBe(commandLaunch)
  expect({
    ...commandLaunch.decode(request.params),
    rest: request.rest,
  }).toEqual({
    name: 'set-layout',
    groupId: 'application',
    argDefaultValues: { layoutId: 'ttc', label: '100%' },
    rest: 'file=a.kcl&vercel-playwright-token=private&workspace=design',
  })
})
it('rejects unreadable shared code without losing unrelated parameters', () => {
  const request = readLaunch(
    '?create-file&code=%25&name=x&pool=abc',
    false,
    testLaunches,
    []
  )!
  expect(request.owner).toBe(fileLaunch)
  expect(fileLaunch.decode(request.params)).toEqual({ kind: 'invalid' })
  expect(request.rest).toBe('pool=abc')
})
it('preserves a library named settings underneath a legacy dialog', () => {
  expect(
    readBookmark({
      pathname: '/library/settings/settings',
      search: '?tab=user',
    })
  ).toEqual({
    pathname: '/home',
    search: '?library=settings&settings=user',
  })
})

describe('search parameters at browser startup', () => {
  function search(href: string, desktop: boolean) {
    return entryAddress(new URL(href), desktop).search
  }
  it('should read search params from normal browser router URLs', () => {
    expect(
      search('https://zoo.dev/?project-id=abc&ask-open-desktop=true', false)
    ).toEqual('?project-id=abc&ask-open-desktop=true')
  })

  it('should read search params from hash router root URLs', () => {
    expect(search('http://localhost:3000/#/?project-id=abc', true)).toEqual(
      '?project-id=abc'
    )
  })

  it('should read search params from hash router root URLs without a slash', () => {
    expect(
      search(
        'file:///Applications/Zoo%20Design%20Studio.app/index.html#?project-id=abc',
        true
      )
    ).toEqual('?project-id=abc')
  })

  it('should read search params from hash router route URLs', () => {
    expect(
      search(
        'file:///Applications/Zoo%20Design%20Studio.app/index.html#/home?project-id=abc',
        true
      )
    ).toEqual('?project-id=abc')
  })

  it('should ignore nested hash fragments after hash router search params', () => {
    expect(
      search('http://localhost:3000/#/home?project-id=abc#section', true)
    ).toEqual('?project-id=abc')
  })

  it('should fall back to document search when a hash router URL has no route search', () => {
    expect(search('http://localhost:3000/?debug=true#/home', true)).toEqual(
      '?debug=true'
    )
  })
})

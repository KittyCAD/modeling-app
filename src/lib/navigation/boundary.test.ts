import { createWorkspaceTabs } from '@src/lib/workspaces/tabs'
import { createTabActions } from '@src/lib/workspaces/tabActions'
import { authEntry } from '@src/lib/auth/navigation'
import { selectionEntry } from '@src/lib/navigation/selection'
import { signal } from '@preact/signals-core'
import {
  settingsVisit,
  settingsPersistence,
} from '@src/lib/settings/navigation'
import { afterEach, expect, it, vi } from 'vitest'
import { redirect, type Screen } from '@src/lib/navigation/navigation'
import { createBrowserBoundary } from '@src/lib/navigation/boundary'
import {
  initialEntry,
  publicPath,
  restoreVisit,
  visitFor,
} from '@src/lib/navigation/visit'
import { createNavigationService } from '@src/lib/navigation/registry/service'

let stop: (() => void) | undefined
afterEach(() => {
  stop?.()
  vi.restoreAllMocks()
  history.replaceState(null, '', '/')
})
function mount(path: string, routes: Screen[] = [], desktop = false) {
  history.replaceState(null, '', path)
  const push = vi.spyOn(history, 'pushState')
  const replace = vi.spyOn(history, 'replaceState')
  const service = createNavigationService()
  const boundary = createBrowserBoundary(
    [...routes, { path: '*' }],
    window,
    desktop,
    signal([settingsPersistence])
  )
  stop = boundary.start(service, () => undefined)
  return { service, push, replace, navigation: boundary.navigation }
}
function pop(state: unknown) {
  window.dispatchEvent(new PopStateEvent('popstate', { state }))
}
it('restores presentation on reload while a copy or changed resource gets its own defaults', async () => {
  const { service, push, navigation } = mount('/home')
  expect(location.pathname).toBe('/')
  const home = history.state
  await service.navigate('/home?workspace=manufacture', {
    state: {
      workspaceTabId: 'factory',
      revealArea: { requestId: 'once', areaId: 'jobs' },
    },
  })
  const factory = history.state
  expect(push).toHaveBeenCalledTimes(1)
  expect(location.pathname + location.search).toBe('/')
  expect(navigation.href('/home?workspace=manufacture')).toBe('/')
  expect(initialEntry(location, factory)).toMatchObject({
    search: '?workspace=manufacture',
    state: { workspaceTabId: 'factory' },
  })
  expect(initialEntry(location, null).search).toBe('')
  expect(
    initialEntry(new URL('/?job=another', location.href), factory).search
  ).toBe('?job=another')
  expect(restoreVisit(factory)?.state).not.toHaveProperty('revealArea')
  pop(home)
  expect(selectionEntry(service.selection.peek()).search).toBe('')
  pop(factory)
  expect(selectionEntry(service.selection.peek()).search).toBe(
    '?workspace=manufacture'
  )
  expect(push).toHaveBeenCalledTimes(1)
  stop?.()
  pop(home)
  expect(selectionEntry(service.selection.peek()).search).toBe(
    '?workspace=manufacture'
  )
})
it('keeps launch instructions in memory only and rejects malformed or command-bearing visits', () => {
  const { service } = mount('/home?cmd=Open&groupId=App&arg=secret&pool=one')
  expect(selectionEntry(service.selection.peek()).search).toContain('cmd=Open')
  expect(location.search).toBe('?pool=one')
  expect(JSON.stringify(history.state)).not.toContain('secret')
  const before = service.selection.peek()
  pop({ zoo: 1, target: null })
  pop({ ...history.state, query: [['create-file', '']] })
  expect(service.selection.peek()).toBe(before)
})
it('replaces a startup redirect and publishes only the final Settings section under the desktop hash', async () => {
  const { service, push } = mount(
    '/index.html#/file/old',
    [
      {
        path: '/file/old',
        loader: () => redirect('/local/%2Fpart?file=a%23b.kcl'),
      },
    ],
    true
  )
  await vi.waitFor(() =>
    expect(location.hash).toBe('#/local/%2Fpart?file=a%23b.kcl')
  )
  expect(push).not.toHaveBeenCalled()
  await service.navigate(
    '/local/%2Fpart/settings?file=a%23b.kcl&tab=user#workspaces'
  )
  await service.navigate(
    '/local/%2Fpart/settings?file=a%23b.kcl&tab=project#units',
    { replace: true }
  )
  expect(push).toHaveBeenCalledTimes(1)
  expect(location.hash).toBe(
    '#/local/%2Fpart/settings?file=a%23b.kcl&tab=project#units'
  )
  expect(
    settingsVisit(restoreVisit(history.state, [settingsPersistence])?.state)
      ?.section
  ).toEqual({
    tab: 'project',
    target: 'units',
  })
})
it('publishes a single visit for an explicit action that redirects', async () => {
  const { service, push, replace } = mount('/home', [
    { path: '/file/old', loader: () => redirect('/file/moved') },
    { path: '/file/moved', loader: () => redirect('/project/bracket') },
  ])
  await service.navigate('/file/old')
  expect(location.pathname).toBe('/project/bracket')
  expect(push).toHaveBeenCalledTimes(1)
  expect(replace).toHaveBeenCalledTimes(1)
})
it('surfaces a redirect loop and accepts the next selection', async () => {
  const { service, navigation } = mount('/home', [
    { path: '/loop', loader: () => redirect('/loop') },
  ])
  await service.navigate('/loop')
  expect(navigation.presentation.peek()?.failure?.error).toEqual(
    new Error('Too many navigation redirects')
  )
  await service.navigate('/home')
  expect(navigation.presentation.peek()?.failure).toBeUndefined()
  expect(navigation.loading).toBe(false)
})
it('uses traversal state even if the address differs and aborts superseded loads without publishing', async () => {
  let release: () => void = () => {}
  const pending = new Promise<void>((resolve) => {
    release = resolve
  })
  let signal: AbortSignal | undefined
  const { service, push, replace } = mount('/', [
    {
      path: '/project/slow',
      loader: async ({ request }) => {
        signal = request.signal
        await pending
        return null
      },
    },
  ])
  const visit = (path: string) =>
    visitFor(initialEntry(new URL(path, location.href), null))
  pop(visit('/project/slow'))
  pop(visit('/?job=missing'))
  release()
  await pending
  expect(signal?.aborted).toBe(true)
  expect(selectionEntry(service.selection.peek()).search).toBe('?job=missing')
  expect(push).not.toHaveBeenCalled()
  expect(replace).toHaveBeenCalledTimes(1)
})
it('follows browser-only fragment changes in the same Settings dialog', async () => {
  const path = '/project/part/settings?file=main.kcl&tab=user'
  const { service, push } = mount('/project/part?file=main.kcl', [
    { path: '/project/:id', dialogs: { '/settings': 'settings' } },
  ])
  const section = { tab: 'user', target: 'textWrapping' }
  await service.navigate(path + '#textWrapping', {
    state: { workspaceTabId: 'design', settings: { section, fromApp: true } },
  })
  const original = history.state
  expect(original.dialog.fromApp).toBe(true)
  const current = () => selectionEntry(service.selection.peek())
  history.replaceState(null, '', path + '#majorGridSpacing')
  pop(null)
  expect(current().hash).toBe('#majorGridSpacing')
  expect(settingsVisit(current().state)?.section.target).toBe(
    'majorGridSpacing'
  )
  expect(history.state.tabId).toBe('design')
  expect(history.state.key).not.toBe(original.key)
  // Back now leads to another Settings section, so Close must use the owner.
  expect(settingsVisit(current().state)?.fromApp).toBe(false)
  const second = history.state
  pop(original)
  expect(current().hash).toBe('#textWrapping')
  pop(second)
  expect(current().hash).toBe('#majorGridSpacing')
  expect(push).toHaveBeenCalledTimes(1)
})
it('ignores a missing visit when the resource or query changes', () => {
  const path = '/home/settings?tab=user'
  const { service } = mount(path + '#textWrapping')
  for (const next of [
    '/home/settings?tab=project',
    '/project/part/settings?tab=user',
  ]) {
    history.replaceState(null, '', next + '#majorGridSpacing')
    pop(null)
    expect(selectionEntry(service.selection.peek()).hash).toBe('#textWrapping')
  }
})
it('normalizes trailing slashes and restores a direct global Settings section', async () => {
  const { service } = mount('/settings?tab=user#workspaces', [
    { path: '/home', dialogs: { '/settings': 'settings' } },
  ])
  expect(location.pathname).toBe('/home/settings')
  expect(
    settingsVisit(restoreVisit(history.state, [settingsPersistence])?.state)
      ?.section
  ).toEqual({
    tab: 'user',
    target: 'workspaces',
  })
  await service.navigate('/project/bracket/?file=main.kcl')
  expect(history.state.target).toMatchObject({
    kind: 'project',
    id: 'bracket',
    file: 'main.kcl',
  })
  expect(location.pathname).toBe('/project/bracket')
})
it('round trips encoded resources without storing tab operations', () => {
  const path = '/project/cloud?version=v1&file=a%2Fb%23c.kcl&tag=1&tag=2'
  const visit = visitFor({
    ...initialEntry(new URL(path, location.href), null),
    state: { replaceProject: true, newHomeProject: true },
  })
  expect(publicPath(visit)).toBe(path)
  expect(restoreVisit(visit)?.state).not.toHaveProperty('replaceProject')
})

function switchingTabs(loader: NonNullable<Screen['loader']>) {
  const { service, navigation, push } = mount('/home', [
    { path: '/library/slow', loader },
  ])
  const tabs = createWorkspaceTabs()
  tabs.visitHome('/library/slow', 'home:slow', 'first')
  tabs.visitHome('/home', 'home:current', 'second')
  const actions = createTabActions(
    tabs,
    () => service,
    () => undefined,
    () => undefined
  )
  const [slow, current] = tabs.items.peek()
  return { tabs, actions, slow, current, navigation, push }
}

it('cancels the pending selection when the user reselects the displayed tab', async () => {
  const pending = Promise.withResolvers<undefined>()
  const { tabs, actions, slow, current, push } = switchingTabs(
    () => pending.promise
  )
  const switching = actions.selectTab(slow)
  await actions.selectTab(current)
  pending.resolve(undefined)
  await switching
  expect(location.pathname).toBe('/')
  expect(push).not.toHaveBeenCalled()
  tabs.dispose()
})

it('retains the displayed tab when its neighbor cannot open during close', async () => {
  const { tabs, actions, current, navigation } = switchingTabs(() =>
    Promise.reject(new Error('Missing library'))
  )
  await actions.closeTab()
  expect(tabs.items.peek()).toContain(current)
  expect(navigation.presentation.peek()?.entry.pathname).toBe('/home')
  tabs.dispose()
})

it('retains the outgoing tab when another navigation supersedes close', async () => {
  const pending = Promise.withResolvers<undefined>()
  const { tabs, actions, current, navigation } = switchingTabs(
    () => pending.promise
  )
  const closing = actions.closeTab()
  await navigation.navigate('/home?workspace=design')
  pending.resolve(undefined)
  await closing
  expect(tabs.items.peek()).toContain(current)
  tabs.dispose()
})

it('shows the unavailable address without pushing a failed visit', async () => {
  const { service, push, navigation } = mount('/home', [
    {
      path: '/project/missing',
      loader: () => Promise.reject(new Error('missing')),
    },
  ])
  await service.navigate('/project/missing')
  expect(location.pathname).toBe('/project/missing')
  expect(navigation.presentation.peek()?.failure?.error).toEqual(
    new Error('missing')
  )
  expect(push).not.toHaveBeenCalled()
})

it('retains the Settings section when the loader redirects through sign-in', async () => {
  const target =
    '/project/bracket/settings?file=hello%20world.kcl&tab=user#workspaces'
  mount(target, [
    {
      path: '/project/:id',
      dialogs: { '/settings': 'settings' },
      loader: ({ request }) =>
        redirect(
          '/signin?' +
            new URLSearchParams({ callbackUrl: request.url }).toString()
        ),
    },
  ])
  await vi.waitFor(() => expect(location.pathname).toBe('/signin'))
  expect(authEntry(location, location.origin).returnTo).toBe(target)
})

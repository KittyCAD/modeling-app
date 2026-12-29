import { testLaunches } from '@src/test-setup/launch'
import toast from 'react-hot-toast'
import { testAddresses } from '@src/test-setup/scopeAddresses'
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
  const persistence = signal([settingsPersistence])
  const boundary = createBrowserBoundary(
    [...routes, { path: '*' }],
    window,
    desktop,
    persistence,
    testAddresses,
    signal(testLaunches)
  )
  stop = boundary.start(service, () => undefined)
  return {
    service,
    push,
    replace,
    navigation: boundary.navigation,
    persistence,
  }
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
    '/local/%2Fpart?file=a%23b.kcl&settings=user#workspaces'
  )
  await service.navigate(
    '/local/%2Fpart?file=a%23b.kcl&settings=project#units',
    { replace: true }
  )
  expect(push).toHaveBeenCalledTimes(1)
  expect(location.hash).toBe(
    '#/local/%2Fpart?file=a%23b.kcl&settings=project#units'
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
  expect(navigation.presentation.peek()?.entry.pathname).toBe('/home')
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
      loader: async ({ signal: pendingSignal }) => {
        signal = pendingSignal
        await pending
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
it('follows a browser-only fragment change over the same project and restores both Settings visits', async () => {
  const { service, push } = mount('/project/part?file=main.kcl', [
    { path: '/project/:id', dialogs: { settings: 'settings' } },
  ])
  await service.navigate(
    '/project/part?file=main.kcl&workspace=modeling&settings=user#textWrapping',
    {
      state: {
        workspaceTabId: 'design',
        settings: {
          section: { tab: 'user', target: 'textWrapping' },
          fromApp: true,
        },
      },
    }
  )
  const original = history.state
  const current = () => selectionEntry(service.selection.peek())
  const address = location.pathname + location.search
  history.replaceState(null, '', address + '#majorGridSpacing')
  pop(null)
  expect(current().hash).toBe('#majorGridSpacing')
  expect(settingsVisit(current().state)).toEqual({
    section: { tab: 'user', target: 'majorGridSpacing' },
    fromApp: false,
  })
  expect(history.state.tabId).toBe('design')
  expect(history.state.workspace).toBe('modeling')
  expect(history.state.key).not.toBe(original.key)
  const second = history.state
  pop(original)
  expect(current().hash).toBe('#textWrapping')
  pop(second)
  expect(current().hash).toBe('#majorGridSpacing')
  expect(push).toHaveBeenCalledTimes(1)
})

it('ignores a stateless change to a different resource or query', () => {
  const { service } = mount('/?settings=user#textWrapping')
  for (const next of ['/?settings=project', '/project/part?settings=user']) {
    history.replaceState(null, '', next + '#majorGridSpacing')
    pop(null)
    expect(selectionEntry(service.selection.peek()).hash).toBe('#textWrapping')
  }
})

it('normalizes trailing slashes and restores a direct global Settings section', async () => {
  const { service } = mount('/settings?tab=user#workspaces', [
    { path: '/home', dialogs: { settings: 'settings' } },
  ])
  expect(location.pathname).toBe('/')
  expect(
    settingsVisit(restoreVisit(history.state, [settingsPersistence])?.state)
      ?.section
  ).toEqual({
    tab: 'user',
    target: 'workspaces',
  })
  await service.navigate('/project/bracket/?file=main.kcl')
  expect(location.search).toBe('?file=main.kcl')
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
    { path: '/slow', loader },
  ])
  const tabs = createWorkspaceTabs()
  tabs.visitHome('/slow', 'home:slow', 'first')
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

it('cancels a pending visit when its destination tab is closed', async () => {
  const pending = Promise.withResolvers<undefined>()
  const loader = vi.fn<NonNullable<Screen['loader']>>(() => pending.promise)
  const { tabs, actions, slow, current, navigation, push } =
    switchingTabs(loader)
  const switching = actions.selectTab(slow)
  expect(loader).toHaveBeenCalledOnce()
  await actions.closeTab(slow.id)
  expect(loader.mock.calls[0][0].signal.aborted).toBe(true)
  pending.resolve(undefined)
  await switching
  expect(tabs.items.peek()).toEqual([current])
  expect(navigation.presentation.peek()?.entry.pathname).toBe('/home')
  expect(push).not.toHaveBeenCalled()
  tabs.dispose()
})

it('restores the displayed visit when the destination of Back closes during loading', async () => {
  const pending = Promise.withResolvers<undefined>()
  const loader = vi.fn<NonNullable<Screen['loader']>>(() => pending.promise)
  const { tabs, actions, slow, current, navigation, push } =
    switchingTabs(loader)
  const displayed = history.state
  const destination = visitFor({
    ...initialEntry(new URL(slow.href, location.href), null),
    state: { workspaceTabId: slow.id },
  })
  // The browser moves the address bar before sending popstate.
  history.replaceState(destination, '', slow.href)
  pop(destination)
  await actions.closeTab(slow.id)
  pending.resolve(undefined)
  await pending.promise
  expect(loader.mock.calls[0][0].signal.aborted).toBe(true)
  expect(tabs.items.peek()).toEqual([current])
  expect(navigation.presentation.peek()?.entry.pathname).toBe('/home')
  expect(location.pathname).toBe('/')
  expect(history.state).toEqual(displayed)
  expect(push).not.toHaveBeenCalled()
  tabs.dispose()
})

it('preserves the prior visit when reselecting the displayed tab during Back', async () => {
  const pending = Promise.withResolvers<undefined>()
  const loader = vi.fn<NonNullable<Screen['loader']>>()
  const { service, navigation, replace } = mount('/home', [
    { path: '/slow', loader },
  ])
  await service.navigate('/slow')
  const prior = history.state
  await service.navigate('/project/current')
  const current = history.state
  loader.mockReturnValueOnce(pending.promise)
  const go = vi.spyOn(history, 'go').mockImplementation(() => {})
  history.replaceState(prior, '', '/slow')
  replace.mockClear()
  pop(prior)
  service.cancelPending()
  pending.resolve(undefined)
  await pending.promise
  expect(replace).not.toHaveBeenCalled()
  expect(go).toHaveBeenCalledExactlyOnceWith(1)
  history.replaceState(current, '', '/project/current')
  pop(current)
  expect(navigation.presentation.peek()?.entry.pathname).toBe(
    '/project/current'
  )
  history.replaceState(prior, '', '/slow')
  pop(prior)
  await vi.waitFor(() =>
    expect(navigation.presentation.peek()?.entry.pathname).toBe('/slow')
  )
})

it('keeps a native project anchor when republishing the current visit without reloading it', async () => {
  const loader = vi.fn<NonNullable<Screen['loader']>>()
  const { service, persistence } = mount('/home', [
    { path: '/project/*', loader },
  ])
  await service.navigate('/project/one')
  const key = service.selection.peek().key
  history.pushState(null, '', '/project/one#part')
  pop(null)
  persistence.value = [...persistence.peek()]
  expect(location.hash).toBe('#part')
  expect(selectionEntry(service.selection.peek())).toMatchObject({
    key,
    hash: '#part',
  })
  expect(loader).toHaveBeenCalledOnce()
})

it('does not republish a stale fragment when Back keeps the same project entry key', async () => {
  const { service, replace } = mount('/home')
  await service.navigate('/project/one')
  history.pushState(null, '', '/project/one#part')
  pop(null)
  expect(location.hash).toBe('#part')
  replace.mockClear()
  history.back()
  await vi.waitFor(() =>
    expect(selectionEntry(service.selection.peek()).hash).toBe('')
  )
  expect(location.hash).toBe('')
  expect(replace).not.toHaveBeenCalled()
})

it('counts browser fragment entries when canceling Back across them', async () => {
  const pending = Promise.withResolvers<undefined>()
  const loader = vi.fn<NonNullable<Screen['loader']>>()
  const { service } = mount('/home', [{ path: '/first', loader }])
  await service.navigate('/first')
  const first = history.state
  history.pushState(null, '', '/first#part')
  pop(null)
  expect(loader).toHaveBeenCalledOnce()
  await service.navigate('/current')
  const current = history.state
  loader.mockReturnValueOnce(pending.promise)
  const go = vi.spyOn(history, 'go').mockImplementation((delta) => {
    if (delta === 2) {
      history.replaceState(current, '', '/current')
      pop(current)
    } else {
      history.replaceState(null, '', '/first#part')
      pop(null)
    }
  })
  history.replaceState(first, '', '/first')
  pop(first)
  service.cancelPending()
  pending.resolve(undefined)
  await service.navigate('/next')
  expect(location.pathname).toBe('/next')
  expect(go).toHaveBeenCalledExactlyOnceWith(2)
})

it.each(['unmanaged entry', 'missing event'])(
  'releases pending writes after a failed Back restoration (%s)',
  async (cause) => {
    const pending = Promise.withResolvers<undefined>()
    const loader = vi.fn<NonNullable<Screen['loader']>>()
    const { service } = mount('/home', [{ path: '/first', loader }])
    await service.navigate('/first')
    const first = history.state
    await service.navigate('/current')
    loader.mockReturnValueOnce(pending.promise)
    vi.spyOn(history, 'go').mockImplementation(() => {})
    history.replaceState(first, '', '/first')
    pop(first)
    vi.useFakeTimers()
    try {
      service.cancelPending()
      pending.resolve(undefined)
      await service.navigate('/next')
      if (cause === 'missing event') vi.runOnlyPendingTimers()
      else {
        history.replaceState(null, '', '/first#part')
        pop(null)
      }
      expect(location.pathname).toBe('/next')
      await service.navigate('/last')
      expect(location.pathname).toBe('/last')
    } finally {
      vi.useRealTimers()
    }
  }
)

it.each(['fails', 'is canceled'])(
  'restores the displayed visit if a chat supersedes Back and then %s',
  async (outcome) => {
    const loading = Promise.withResolvers<undefined>()
    const other = Promise.withResolvers<undefined>()
    const loader = vi.fn<NonNullable<Screen['loader']>>()
    const { service, navigation } = mount('/home', [
      { path: '/first', loader },
      { path: '/other', loader: () => other.promise },
    ])
    await service.navigate('/first')
    const first = history.state
    await service.navigate('/current')
    const current = history.state
    loader.mockReturnValueOnce(loading.promise)
    const go = vi.spyOn(history, 'go').mockImplementation(() => {
      history.replaceState(current, '', '/current')
      pop(current)
    })
    history.replaceState(first, '', '/first')
    pop(first)
    const selectChat = vi.fn()
    const switching = service.navigate('/other', { onCommit: selectChat })
    if (outcome === 'fails') other.reject(new Error('Missing chat project'))
    else {
      service.cancelPending()
      other.resolve(undefined)
    }
    loading.resolve(undefined)
    await switching
    expect(selectChat).not.toHaveBeenCalled()
    expect(navigation.presentation.peek()?.entry.pathname).toBe('/current')
    expect(location.pathname).toBe('/current')
    expect(go).toHaveBeenCalledExactlyOnceWith(1)
  }
)

it('shows why a chat visit failed while keeping the original project selected', async () => {
  const error = vi.spyOn(toast, 'error')
  const { service, navigation } = mount('/project/first', [
    {
      path: '/project/other',
      loader: () =>
        Promise.reject(new Error('Could not load project settings')),
    },
  ])
  const selectChat = vi.fn()
  await service.navigate('/project/other', { onCommit: selectChat })
  expect(selectChat).not.toHaveBeenCalled()
  expect(navigation.presentation.peek()?.entry.pathname).toBe('/project/first')
  expect(location.pathname).toBe('/project/first')
  expect(error.mock.calls[0]?.[0]).toContain('Could not load project settings')
})

it('refreshes only the last replacement file if the user cancels the switch', async () => {
  const pending = Promise.withResolvers<undefined>()
  const { service, navigation, push } = mount('/project/first?file=part.kcl', [
    { path: '/slow', loader: () => pending.promise },
  ])
  const key = service.selection.peek().key
  const switching = service.navigate('/slow')
  for (const file of ['middle.kcl', 'last.kcl']) {
    await service.navigate('/project/first?file=' + file, {
      replace: true,
      refreshIf: () => service.selection.peek().key === key,
    })
  }
  expect(location.search).toBe('?file=part.kcl')
  service.cancelPending()
  pending.resolve(undefined)
  await switching
  expect(navigation.presentation.peek()?.entry.search).toBe('?file=last.kcl')
  expect(location.search).toBe('?file=last.kcl')
  expect(push).not.toHaveBeenCalled()
})

it('keeps loading the replacement file when reselecting the original tab twice', async () => {
  const pending = Promise.withResolvers<undefined>()
  const fallback = Promise.withResolvers<undefined>()
  const loader = vi.fn<NonNullable<Screen['loader']>>()
  const { service } = mount('/home', [
    { path: '/slow', loader: () => pending.promise },
    { path: '/project/first', loader },
  ])
  await service.navigate('/project/first?file=part.kcl')
  loader.mockClear().mockReturnValueOnce(fallback.promise)
  const switching = service.navigate('/slow')
  await service.navigate('/project/first?file=main.kcl', {
    replace: true,
    refreshIf: () => true,
  })
  service.cancelPending()
  expect(loader).toHaveBeenCalledOnce()
  service.cancelPending()
  pending.resolve(undefined)
  fallback.resolve(undefined)
  await switching
  expect(loader.mock.calls[0][0].signal.aborted).toBe(false)
  expect(location.search).toBe('?file=main.kcl')
})

it('replaces a slow fallback refresh when main.kcl appears after canceling a switch', async () => {
  const pending = Promise.withResolvers<undefined>()
  const fallback = Promise.withResolvers<undefined>()
  const loader = vi.fn<NonNullable<Screen['loader']>>()
  const { service, navigation, push } = mount('/home', [
    { path: '/slow', loader: () => pending.promise },
    { path: '/project/first', loader },
  ])
  await service.navigate('/project/first?file=a.kcl')
  push.mockClear()
  loader.mockClear().mockReturnValueOnce(fallback.promise)
  const key = service.selection.peek().key
  const switching = service.navigate('/slow')
  const options = {
    replace: true,
    refreshIf: () => service.selection.peek().key === key,
  }
  await service.navigate('/project/first?file=b.kcl', options)
  expect(loader).not.toHaveBeenCalled()
  service.cancelPending()
  expect(loader).toHaveBeenCalledOnce()
  await service.navigate('/project/first?file=b.kcl', options)
  expect(loader).toHaveBeenCalledOnce()
  await service.navigate('/project/first?file=main.kcl', options)
  pending.resolve(undefined)
  fallback.resolve(undefined)
  await switching
  expect(loader.mock.calls[0][0].signal.aborted).toBe(true)
  expect(navigation.presentation.peek()?.entry.search).toBe('?file=main.kcl')
  expect(location.search).toBe('?file=main.kcl')
  expect(push).not.toHaveBeenCalled()
})

it.each([false, true])(
  'rechecks the latest file choice while sharing a pending read (reselected: %s)',
  async (reselected) => {
    const pending = Promise.withResolvers<undefined>()
    const { service, navigation } = mount('/home', [
      {
        path: '/project/first',
        loader: ({ url }) =>
          url.searchParams.get('file') === 'b.kcl'
            ? pending.promise
            : undefined,
      },
    ])
    await service.navigate('/project/first?file=a.kcl')
    let replaced = true
    const opening = service.navigate('/project/first?file=b.kcl', {
      replace: true,
      refreshIf: () => replaced,
    })
    replaced = false
    if (reselected) {
      await service.navigate('/project/first?file=b.kcl', {
        replace: true,
        refreshIf: () => true,
      })
    }
    pending.resolve(undefined)
    await opening
    const expected = reselected ? '?file=b.kcl' : '?file=a.kcl'
    expect(navigation.presentation.peek()?.entry.search).toBe(expected)
    expect(location.search).toBe(expected)
  }
)

it.each(['cancels', 'fails', 'succeeds'])(
  'resumes an interrupted file refresh only if a later chat switch stays on the project (%s)',
  async (result) => {
    const pending = Promise.withResolvers<undefined>()
    const file = Promise.withResolvers<undefined>()
    const loader = vi.fn<NonNullable<Screen['loader']>>()
    const { service, navigation } = mount('/home', [
      { path: '/project/a', loader },
      { path: '/project/b', loader: () => pending.promise },
    ])
    await service.navigate('/project/a?file=part.kcl')
    loader.mockClear().mockReturnValueOnce(file.promise)
    const key = service.selection.peek().key
    const refresh = service.navigate('/project/a?file=main.kcl', {
      replace: true,
      refreshIf: () => service.selection.peek().key === key,
    })
    const switching = service.navigate('/project/b', { onCommit: vi.fn() })
    expect(loader.mock.calls[0][0].signal.aborted).toBe(true)
    if (result === 'cancels') service.cancelPending()
    if (result === 'fails') pending.reject(new Error('Cannot open B'))
    else pending.resolve(undefined)
    file.resolve(undefined)
    await Promise.all([refresh, switching])
    if (result === 'succeeds') {
      expect(loader).toHaveBeenCalledOnce()
      expect(location.pathname).toBe('/project/b')
    } else {
      expect(loader).toHaveBeenCalledTimes(2)
      expect(navigation.presentation.peek()?.entry.search).toBe(
        '?file=main.kcl'
      )
      expect(location.search).toBe('?file=main.kcl')
    }
  }
)

it('keeps loading when another tab with the same address closes', async () => {
  const pending = Promise.withResolvers<undefined>()
  const { tabs, actions, slow, current, navigation } = switchingTabs(
    () => pending.promise
  )
  tabs.visitHome(slow.href, 'home:duplicate')
  tabs.visitHome(current.href, current.id)
  const switching = actions.selectTab(slow)
  await actions.closeTab('home:duplicate')
  pending.resolve(undefined)
  await switching
  expect(navigation.presentation.peek()?.entry.state?.workspaceTabId).toBe(
    slow.id
  )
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
    '/project/bracket?file=hello%20world.kcl&settings=user#workspaces'
  mount(target, [
    {
      path: '/project/bracket',
      dialogs: { settings: 'settings' },
      loader: ({ url }) =>
        redirect(
          '/signin?' + new URLSearchParams({ callbackUrl: url.href }).toString()
        ),
    },
  ])
  await vi.waitFor(() => expect(location.pathname).toBe('/signin'))
  expect(authEntry(location, location.origin).returnTo).toBe(target)
})

it('publishes legacy library bookmarks as global selections and restores them on Back', async () => {
  const { service, push } = mount(
    '/library/team%2Fa%252Fb/settings?tab=user&sort_by=name#units'
  )
  expect(location.pathname + location.search + location.hash).toBe(
    '/?sort_by=name&library=team%2Fa%252Fb&settings=user#units'
  )
  const visit = history.state
  await service.navigate('/home')
  pop(visit)
  expect(selectionEntry(service.selection.peek())).toMatchObject({
    pathname: '/home',
    search: '?sort_by=name&library=team%2Fa%252Fb&settings=user',
    hash: '#units',
  })
  expect(push).toHaveBeenCalledTimes(1)
})

it('keeps a sign-in launch in memory but out of copied links, history and reload', async () => {
  const project =
    '/project/bracket?file=part.kcl&cmd=Open&groupId=App&arg=private'
  const { navigation, service } = mount(project, [
    {
      path: '/project/bracket',
      loader: ({ url }) =>
        redirect(
          '/signin?' + new URLSearchParams({ callbackUrl: url.href }).toString()
        ),
    },
  ])
  await vi.waitFor(() => expect(location.pathname).toBe('/signin'))
  const live = navigation.presentation.peek()?.entry
  if (!live) throw new Error('Sign-in did not open')
  expect(authEntry(live, location.origin).returnTo).toBe(project)
  const durable = '/project/bracket?file=part.kcl'
  expect(authEntry(location, location.origin).returnTo).toBe(durable)
  expect(JSON.stringify(history.state)).not.toContain('private')
  expect(
    authEntry(initialEntry(location, history.state), location.origin).returnTo
  ).toBe(durable)
  const signIn = history.state
  await service.navigate('/home')
  pop(signIn)
  expect(
    authEntry(selectionEntry(service.selection.peek()), location.origin)
      .returnTo
  ).toBe(durable)
})

it('restores an external sign-in launch once in the originating tab', () => {
  const { navigation } = mount('/home')
  const callback = new URL(
    '/project/part?file=a.kcl&cmd=Open&groupId=App&arg=private#units',
    location.origin
  )
  const signIn = new URL('https://accounts.example/signin')
  signIn.searchParams.set('callbackUrl', callback.href)
  const link = navigation.externalLink(signIn.href)
  expect(link.href).not.toContain('private')
  expect(new URL(link.href).searchParams.get('callbackUrl')).toBe(
    location.origin + '/project/part?file=a.kcl#units'
  )
  const departed = new URL(link.depart())
  expect(departed.href).not.toContain('private')
  const returned = departed.searchParams.get('callbackUrl')
  if (!returned) throw new Error('Missing return destination')
  stop?.()
  const changed = mount(returned.replace('/project/part', '/project/other'))
  expect(changed.navigation.presentation.peek()?.launch).toBeUndefined()
  stop?.()
  const resumed = mount(returned)
  expect(
    resumed.navigation.presentation.peek()?.launch?.params.get('arg')
  ).toBe('private')
  expect(location.pathname + location.search + location.hash).toBe(
    '/project/part?file=a.kcl#units'
  )
  expect(JSON.stringify(history.state)).not.toContain('private')
  stop?.()
  const replay = mount(returned)
  expect(replay.navigation.presentation.peek()?.launch).toBeUndefined()
})

it('keeps the durable sign-in destination when session storage is blocked', () => {
  const { navigation } = mount('/home')
  const signIn = new URL('https://accounts.example/signin')
  signIn.searchParams.set(
    'callbackUrl',
    location.origin + '/project/a?cmd=Open&groupId=App&arg=private'
  )
  const link = navigation.externalLink(signIn.href)
  const storage = vi
    .spyOn(window, 'sessionStorage', 'get')
    .mockImplementation(() => {
      throw new DOMException('Storage disabled')
    })
  expect(new URL(link.depart()).searchParams.get('callbackUrl')).toBe(
    location.origin + '/project/a'
  )
  expect(storage).toHaveBeenCalled()
})

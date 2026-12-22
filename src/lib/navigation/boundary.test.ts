import { settingsVisit } from '@src/lib/settings/navigation'
import { afterEach, expect, it, vi } from 'vitest'
import { redirect, type Screen } from '@src/lib/navigation/navigation'
import { createBrowserBoundary } from '@src/lib/navigation/boundary'
import {
  initialEntry,
  publicPath,
  restoreVisit,
  visitFor,
} from '@src/lib/navigation/visit'
import { createRouterRegistryService } from '@src/registry/extensions/router'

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
  const service = createRouterRegistryService()
  const boundary = createBrowserBoundary(
    [...routes, { path: '*' }],
    window,
    desktop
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
  expect(service.getLocation().search).toBe('')
  pop(factory)
  expect(service.getLocation().search).toBe('?workspace=manufacture')
  expect(push).toHaveBeenCalledTimes(1)
  stop?.()
  pop(home)
  expect(service.getLocation().search).toBe('?workspace=manufacture')
})
it('keeps launch instructions in memory only and rejects malformed or command-bearing visits', () => {
  const { service } = mount('/home?cmd=Open&groupId=App&arg=secret&pool=one')
  expect(service.getLocation().search).toContain('cmd=Open')
  expect(location.search).toBe('?pool=one')
  expect(JSON.stringify(history.state)).not.toContain('secret')
  const before = service.getLocation()
  pop({ zoo: 1, target: null })
  pop({ ...history.state, query: [['create-file', '']] })
  expect(service.getLocation()).toBe(before)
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
  expect(settingsVisit(restoreVisit(history.state)?.state)?.section).toEqual({
    tab: 'project',
    target: 'units',
  })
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
  expect(service.getLocation().search).toBe('?job=missing')
  expect(push).not.toHaveBeenCalled()
  expect(replace).toHaveBeenCalledTimes(1)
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

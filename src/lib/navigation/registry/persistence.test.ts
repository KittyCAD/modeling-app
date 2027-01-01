import {
  launchFacet,
  type LaunchInstruction,
} from '@src/lib/navigation/registry/launch'
import { commandLaunch } from '@src/lib/commandBar/registry/launch'
import { testAddresses } from '@src/test-setup/scopeAddresses'
import { signal } from '@preact/signals-core'
import { Registry, contribute, slot } from 'plankton'
import { afterEach, expect, it, vi } from 'vitest'
import { createBrowserBoundary } from '@src/lib/navigation/boundary'
import navigation from '@src/lib/navigation/registry'
import {
  browserNavigationService,
  routerService,
} from '@src/lib/navigation/registry/contract'
import {
  urlPersistenceFacet,
  type UrlField,
} from '@src/lib/navigation/registry/persistence'
import { initialEntry } from '@src/lib/navigation/visit'
import {
  settingsPersistence,
  openSettings,
  settingsVisit,
} from '@src/lib/settings/navigation'

function field(key: string, name = 'test.' + key) {
  const value = signal<string>()
  const owner: UrlField = {
    kind: 'field',
    owner: name,
    key,
    publish: () => value.value,
    restore: (snapshot) => {
      value.value = snapshot
    },
  }
  return { value, binding: contribute(urlPersistenceFacet, () => owner) }
}

let registry: Registry
let stop: (() => void) | undefined
afterEach(async () => {
  stop?.()
  stop = undefined
  await registry?.dispose()
  vi.restoreAllMocks()
  history.replaceState(null, '', '/')
})

async function setup(path: string, instructions: LaunchInstruction[] = []) {
  history.replaceState(null, '', path)
  const push = vi.spyOn(history, 'pushState')
  const replace = vi.spyOn(history, 'replaceState')
  const filter = field('filter')
  const color = field('color')
  const removable = slot([
    filter.binding,
    ...instructions.map((item) => contribute(launchFacet, () => item)),
  ])
  registry = new Registry()
  await registry.configure([
    navigation,
    contribute(launchFacet, () => commandLaunch),
    removable,
    color.binding,
    contribute(urlPersistenceFacet, () => settingsPersistence),
  ])
  const load = vi.fn()
  const boundary = createBrowserBoundary(
    [
      {
        path: '/home',
        loader: load,
        dialogs: { settings: 'settings', telemetry: 'telemetry' },
      },
    ],
    window,
    false,
    registry.observe(urlPersistenceFacet),
    testAddresses,
    registry.observe(launchFacet)
  )
  stop = registry.required(browserNavigationService).mount(boundary)
  const service = registry.required(routerService)
  await vi.waitFor(() =>
    expect(boundary.navigation.presentation.peek()).toBeDefined()
  )
  return {
    filter: filter.value,
    color: color.value,
    removable,
    push,
    replace,
    service,
    load,
    boundary,
  }
}

it('hydrates independent fields once and republishes only their changes over the selected resource', async () => {
  const { filter, color, service, load, push, boundary } = await setup(
    '/?job=123&ui.filter=a%26b&ui.color=blue&cmd=open&groupId=app'
  )
  expect(filter.value).toBe('a&b')
  expect(color.value).toBe('blue')
  const launch = boundary.navigation.presentation.peek()!.launch!
  expect(launch.owner).toBe(commandLaunch)
  expect(commandLaunch.decode(launch.params)).toMatchObject({
    argDefaultValues: {},
  })
  filter.value = 'c #1'
  expect(new URLSearchParams(location.search).get('ui.filter')).toBe('c #1')
  expect(location.search).toContain('job=123')
  expect(location.search).not.toContain('cmd')
  expect(boundary.navigation.href('/home')).toContain('ui.filter=c+%231')
  expect(push).not.toHaveBeenCalled()
  expect(load).toHaveBeenCalledOnce()
  const first = history.state
  await service.navigate('/home?workspace=manufacture')
  color.value = undefined
  expect(location.search).not.toContain('ui.color')
  const second = history.state
  window.dispatchEvent(new PopStateEvent('popstate', { state: first }))
  await vi.waitFor(() => expect(color.value).toBe('blue'))
  window.dispatchEvent(new PopStateEvent('popstate', { state: second }))
  await vi.waitFor(() => expect(color.value).toBeUndefined())
  expect(push).toHaveBeenCalledTimes(1)
})

it('keeps the resource path and restores private history only on the original visit', async () => {
  const { service, load, push } = await setup('/?job=123')
  await openSettings(service, { tab: 'user', target: 'workspaces' })
  const link = location.pathname + location.search + location.hash
  expect(link).toBe('/?job=123&settings=user#workspaces')
  expect(load).toHaveBeenCalledOnce()
  expect(push).toHaveBeenCalledOnce()
  const address = new URL(link, location.href)
  const original = initialEntry(address, history.state, [settingsPersistence])
  const copied = initialEntry(address, null, [settingsPersistence])
  expect(settingsVisit(original.state)?.fromApp).toBe(true)
  expect(settingsVisit(copied.state)).toEqual({
    section: { tab: 'user', target: 'workspaces' },
    fromApp: false,
  })
})

it('publishes field changes during and after a canceled Back without rewriting the previous visit', async () => {
  const { filter, service, load } = await setup('/?ui.filter=previous')
  await service.navigate('/home?job=123')
  const pending = Promise.withResolvers<undefined>()
  load.mockReturnValueOnce(pending.promise)
  history.back()
  await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(3))
  filter.value = 'during'
  expect(location.search).toBe('?ui.filter=previous')
  service.cancelPending()
  pending.resolve(undefined)
  await vi.waitFor(() =>
    expect(location.search).toBe('?job=123&ui.filter=during')
  )
  filter.value = 'after'
  expect(location.search).toBe('?job=123&ui.filter=after')
  history.back()
  await vi.waitFor(() => expect(filter.value).toBe('previous'))
  history.forward()
  await vi.waitFor(() => expect(filter.value).toBe('after'))
})

it('discards a pending traversal when a newer selection wins', async () => {
  const { filter, service, load } = await setup('/?ui.filter=previous')
  await service.navigate('/home?job=123')
  filter.value = 'current'
  const pending = Promise.withResolvers<undefined>()
  load.mockReturnValueOnce(pending.promise)
  history.back()
  await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(3))
  expect(location.search).toBe('?ui.filter=previous')
  expect(filter.value).toBe('current')
  await service.navigate('/home?job=456')
  pending.resolve(undefined)
  await pending.promise
  expect(filter.value).toBe('current')
  await vi.waitFor(() =>
    expect(location.search).toBe('?job=456&ui.filter=current')
  )
  filter.value = 'updated'
  expect(location.search).toBe('?job=456&ui.filter=updated')
})

it('keeps fields independent of a dialog visit, removes retired owners and stops on unmount', async () => {
  const { filter, color, removable, service, push, replace } =
    await setup('/?ui.color=blue')
  filter.value = 'all'
  await openSettings(service, { tab: 'user', target: 'workspaces' })
  await openSettings(service, { tab: 'plugins' })
  expect(location.pathname).toBe('/')
  expect(location.search).toContain('settings=plugins')
  expect(location.search).toContain('ui.filter=all')
  expect(push).toHaveBeenCalledTimes(1)
  await registry.replace(removable, [])
  expect(location.search).not.toContain('ui.filter')
  expect(location.search).toContain('ui.color=blue')
  expect(location.search).toContain('settings=plugins')
  replace.mockClear()
  filter.value = 'none'
  expect(replace).not.toHaveBeenCalled()
  stop?.()
  stop = undefined
  color.value = 'red'
  expect(replace).not.toHaveBeenCalled()
})

it('drops malformed or disabled fields and keeps nonparticipating dialogs transient', async () => {
  const { service, filter, push } = await setup(
    '/?ui.filter=a&ui.filter=b&ui.disabled=1'
  )
  expect(filter.value).toBeUndefined()
  expect(location.search).toBe('')
  await service.navigate('/home/telemetry')
  expect(location.pathname).toBe('/')
  expect(push).not.toHaveBeenCalled()
})

it('rejects duplicate claims before handing one feature another feature’s state', async () => {
  registry = new Registry()
  await registry.configure([
    field('color', 'theme.color').binding,
    field('color', 'parts.color').binding,
  ])
  expect(() => registry.observe(urlPersistenceFacet).value).toThrow(
    /"ui\.color".*"theme\.color".*"parts\.color"/
  )
})

it('keeps an extension instruction private alongside a command and through owner removal', async () => {
  const reveal = {
    keys: ['reveal'],
    order: 50,
    matches: (params) => params.has('reveal'),
    decode: vi.fn((params: URLSearchParams) => params.get('reveal')),
  } satisfies LaunchInstruction
  const { boundary, service, removable, color } = await setup(
    '/?cmd=open&groupId=app&name=part&reveal=private&job=123',
    [reveal]
  )
  const navigation = boundary.navigation
  const first = navigation.presentation.peek()!.launch!
  expect(first.owner).toBe(commandLaunch)
  expect(commandLaunch.decode(first.params).argDefaultValues).toEqual({
    name: 'part',
  })
  expect(location.search).toBe('?job=123')
  expect(navigation.href('/home?reveal=private&job=123')).toBe('/?job=123')
  expect(reveal.decode).not.toHaveBeenCalled()
  expect(first.claim()).toBe(true)
  await service.navigate('/home?' + first.rest, { replace: true })
  const second = navigation.presentation.peek()!.launch!
  expect(second.owner).toBe(reveal)
  expect(reveal.decode(second.params)).toBe('private')
  expect(second.rest).toBe('job=123')
  expect(second.claim()).toBe(true)
  expect(second.claim()).toBe(false)
  const before = navigation.presentation.peek()
  window.dispatchEvent(
    new PopStateEvent('popstate', {
      state: { ...history.state, query: [['reveal', 'forged']] },
    })
  )
  expect(navigation.presentation.peek()).toBe(before)
  await registry.replace(removable, [])
  color.value = 'blue'
  expect(location.search).toBe('?job=123&ui.color=blue')
  expect(JSON.stringify(history.state)).not.toContain('private')
  await service.navigate('/home?reveal=new')
  expect(navigation.presentation.peek()?.launch).toBeUndefined()
})

it('rejects two launch owners for the same key', async () => {
  registry = new Registry()
  await registry.configure([
    contribute(launchFacet, () => commandLaunch),
    contribute(launchFacet, () => ({
      ...commandLaunch,
      takesArgument: undefined,
    })),
  ])
  expect(() => registry.observe(launchFacet).value).toThrow(
    /Conflicting launch key: cmd/
  )
})

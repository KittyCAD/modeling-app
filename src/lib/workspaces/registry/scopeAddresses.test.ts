import { launchFacet } from '@src/lib/navigation/registry/launch'
import { Registry, contribute, slot } from 'plankton'
import { afterEach, expect, it, vi } from 'vitest'
import { signal } from '@preact/signals-core'
import { projectScope } from '@src/lib/projectSession/registry/projectScope'
import { cloudAddress } from '@src/lib/cloudProjects/registry/cloudAddress'
import { localAddress } from '@src/lib/projectSession/registry/localAddress'
import { createBrowserBoundary } from '@src/lib/navigation/boundary'
import { createNavigationService } from '@src/lib/navigation/registry/service'
import {
  scopeAddress,
  scopeAddresses,
  scopeAddressFacet,
} from '@src/lib/workspaces/registry/scopeAddresses'
import type { Load } from '@src/lib/navigation/navigation'
import { redirect } from '@src/lib/navigation/navigation'
import {
  registerScope,
  tabScopeFacet,
} from '@src/lib/workspaces/registry/tabScopes'

function testAddresses(load: Load = () => undefined) {
  return scopeAddresses(
    registry.observe(tabScopeFacet),
    registry.observe(scopeAddressFacet),
    () => load
  )
}

let registry: Registry
let stop: (() => void) | undefined
afterEach(async () => {
  stop?.()
  stop = undefined
  await registry.dispose()
  history.replaceState(null, '', '/')
})

it('lets another extension resolve a bookmark to the existing Project scope and loader', async () => {
  registry = new Registry()
  const loader = vi.fn()
  const bookmarks = slot([
    contribute(scopeAddressFacet, () =>
      scopeAddress(projectScope, '/atproto', {
        read: (did) =>
          did === 'did:example:fixture'
            ? { type: 'cloud', projectId: 'fixture' }
            : undefined,
      })
    ),
  ])
  await registry.configure([
    registerScope(projectScope, () => {}),
    contribute(scopeAddressFacet, () => cloudAddress),
    contribute(scopeAddressFacet, () => localAddress),
    bookmarks,
  ])
  const addresses = testAddresses((input) =>
    loader(projectScope.context(input.url.pathname), input)
  )
  const path = '/atproto/did%3Aexample%3Afixture'
  history.replaceState(null, '', path + '?file=main.kcl')
  const boundary = createBrowserBoundary(
    [{ scope: projectScope }],
    window,
    false,
    signal([]),
    addresses,
    registry.observe(launchFacet)
  )
  const service = createNavigationService()
  stop = boundary.start(service, () => undefined)
  await vi.waitFor(() => expect(location.pathname).toBe('/project/fixture'))
  expect(loader).toHaveBeenCalledWith(
    { type: 'cloud', projectId: 'fixture' },
    expect.objectContaining({ signal: expect.any(AbortSignal) })
  )
  expect(location.search).toBe('?file=main.kcl')
  const visit = history.state
  await service.navigate('/local/%2Ftmp%2Fa%252Fb')
  expect(location.pathname).toBe('/local/%2Ftmp%2Fa%252Fb')
  expect(loader.mock.calls[1][0]).toEqual({ type: 'local', path: '/tmp/a%2Fb' })
  await registry.replace(bookmarks, [])
  expect(addresses.value.select(path).pathname).toBe(path)
  window.dispatchEvent(new PopStateEvent('popstate', { state: visit }))
  await vi.waitFor(() =>
    expect(service.selection.value.shell.cloudId).toBe('fixture')
  )
  expect(loader).toHaveBeenCalledTimes(3)
})

it('disables addresses when the scope is replaced even if its name stays the same', async () => {
  registry = new Registry()
  const owner = slot([registerScope(projectScope, () => {})])
  await registry.configure([
    owner,
    contribute(scopeAddressFacet, () => cloudAddress),
  ])
  const addresses = testAddresses()
  expect(addresses.value.select('/project/a').owner).toBe(cloudAddress)
  await registry.replace(owner, [registerScope({ ...projectScope }, () => {})])
  expect(addresses.value.select('/project/a').owner).toBeUndefined()
  expect(addresses.value.publish('/project/a')).toBe('/project/a')
})

it.each(['address', 'scope'])(
  'keeps a removed %s provider from committing a late redirect',
  async (removed) => {
    registry = new Registry()
    const formats = slot([contribute(scopeAddressFacet, () => cloudAddress)])
    const pending = Promise.withResolvers<ReturnType<typeof redirect>>()
    let loading: AbortSignal | undefined
    const scope = slot([registerScope(projectScope, () => {})])
    await registry.configure([scope, formats])
    const addresses = testAddresses(({ signal }) => {
      loading = signal
      return pending.promise
    })
    const boundary = createBrowserBoundary(
      [{ scope: projectScope }],
      window,
      false,
      signal([]),
      addresses,
      registry.observe(launchFacet)
    )
    const service = createNavigationService()
    stop = boundary.start(service, () => undefined)
    const visit = service.navigate('/project/slow')
    await registry.replace(removed === 'scope' ? scope : formats, [])
    expect(loading?.aborted).toBe(true)
    pending.resolve(redirect('/signin'))
    await visit
    expect(boundary.navigation.presentation.peek()?.failure).toBeDefined()
    expect(location.pathname).toBe('/project/slow')
  }
)

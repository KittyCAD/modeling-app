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
import { tabScopeFacet } from '@src/lib/workspaces/registry/tabScopes'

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
    contribute(tabScopeFacet, () => projectScope),
    contribute(scopeAddressFacet, () => cloudAddress),
    contribute(scopeAddressFacet, () => localAddress),
    bookmarks,
  ])
  const addresses = scopeAddresses(
    registry.observe(tabScopeFacet),
    registry.observe(scopeAddressFacet)
  )
  const path = '/atproto/did%3Aexample%3Afixture'
  history.replaceState(null, '', path + '?file=main.kcl')
  const loader = vi.fn(() => null)
  const boundary = createBrowserBoundary(
    [{ path: '/project/:id', loader }],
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
    expect.objectContaining({ params: { id: 'fixture' } })
  )
  expect(location.search).toBe('?file=main.kcl')
  const visit = history.state
  await service.navigate('/local/%2Ftmp%2Fa%252Fb')
  expect(location.pathname).toBe('/local/%2Ftmp%2Fa%252Fb')
  await registry.replace(bookmarks, [])
  expect(addresses.value.select(path).pathname).toBe(path)
  window.dispatchEvent(new PopStateEvent('popstate', { state: visit }))
  await vi.waitFor(() =>
    expect(service.selection.value.shell.cloudId).toBe('fixture')
  )
  expect(loader).toHaveBeenCalledTimes(2)
})

it('disables addresses when the scope is replaced even if its name stays the same', async () => {
  registry = new Registry()
  const owner = slot([contribute(tabScopeFacet, () => projectScope)])
  await registry.configure([
    owner,
    contribute(scopeAddressFacet, () => cloudAddress),
  ])
  const addresses = scopeAddresses(
    registry.observe(tabScopeFacet),
    registry.observe(scopeAddressFacet)
  )
  expect(addresses.value.select('/project/a').owner).toBe(cloudAddress)
  await registry.replace(owner, [
    contribute(tabScopeFacet, () => ({ ...projectScope })),
  ])
  expect(addresses.value.select('/project/a').owner).toBeUndefined()
  expect(addresses.value.publish('/project/a')).toBe('/project/a')
})

it('keeps a removed address provider from committing a late redirect', async () => {
  registry = new Registry()
  const formats = slot([contribute(scopeAddressFacet, () => cloudAddress)])
  await registry.configure([
    contribute(tabScopeFacet, () => projectScope),
    formats,
  ])
  const addresses = scopeAddresses(
    registry.observe(tabScopeFacet),
    registry.observe(scopeAddressFacet)
  )
  let finish: () => void = () => {}
  const pending = new Promise<Response>((resolve) => {
    finish = () =>
      resolve(
        new Response(null, { status: 302, headers: { Location: '/signin' } })
      )
  })
  const boundary = createBrowserBoundary(
    [{ path: '/project/:id', loader: () => pending }],
    window,
    false,
    signal([]),
    addresses,
    registry.observe(launchFacet)
  )
  const service = createNavigationService()
  stop = boundary.start(service, () => undefined)
  const visit = service.navigate('/project/slow')
  await registry.replace(formats, [])
  finish()
  await visit
  expect(boundary.navigation.presentation.peek()?.failure).toBeDefined()
  expect(location.pathname).toBe('/project/slow')
})

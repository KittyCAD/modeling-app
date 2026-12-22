import type { To, NavigateOptions } from 'react-router-dom'
import { render, screen, cleanup } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Registry, provide, slot } from 'plankton'
import { afterEach, expect, it, onTestFinished, vi } from 'vitest'
import { projectAreas as projects } from '@src/lib/designAreas/registry'
import { librarySearch } from '@src/lib/home/librarySearch'
import { homeComposerArea } from '@src/lib/zookeeper/registry/area'
import { contribute } from 'plankton'
import { LibraryFilter } from '@src/lib/designAreas/LibraryFilter'
import home from '@src/lib/home/registry'
import { homeWorkspaceFor } from '@src/lib/home/registry/workspace'
import { areaChoices } from '@src/lib/workspaces/matching'
import { area } from '@src/lib/workspaces/presets'
import workspaces from '@src/lib/workspaces/registry'
import {
  workspaceAreasFacet,
  workspaceTabsService,
} from '@src/lib/workspaces/registry/contract'
import { historyForTab } from '@src/lib/workspaces/tabs'
import { routerService } from '@src/registry/contracts/router'
import { createRouterRegistryService } from '@src/registry/extensions/router'

let registry: Registry
vi.mock('@src/lib/boot', () => ({ useApp: () => ({ registry }) }))
afterEach(cleanup)

it('offers both global Areas wherever the providers are installed', async () => {
  registry = new Registry()
  onTestFinished(() => registry.dispose())
  const providers = slot([projects, home])
  const areas = registry.observe(workspaceAreasFacet)
  const choices = () =>
    areaChoices(areas.value, 'file', []).choices.map(({ id }) => id)
  await registry.configure([providers])
  expect(choices()).toEqual(['cad', 'home.welcome', 'home.libraries'])
  const projectsView = () => {
    const area = areas.value.find(({ id }) => id === 'cad')
    if (area?.scope !== 'global') throw new Error('Missing Projects Area')
    return area.Component
  }
  const before = projectsView()
  await registry.replace(providers, [])
  expect(choices()).toEqual([])
  await registry.replace(providers, [projects, home])
  expect(projectsView()).toBe(before)
  expect(choices()).toEqual(['cad', 'home.welcome', 'home.libraries'])
})

it('opens Manage Libraries in a fresh active tab and returns to the original Home layout and search', async () => {
  registry = new Registry()
  onTestFinished(() => registry.dispose())
  const router = createRouterRegistryService()
  router.setLocation({
    ...router.getLocation(),
    pathname: '/home',
    key: 'original',
  })
  let entry = 0
  router.setNavigate((to: To | number, options?: NavigateOptions) => {
    if (typeof to !== 'string') throw new Error('Expected a tab URL')
    const { pathname, search } = new URL(to, 'https://app.zoo.dev')
    router.setLocation({
      ...router.getLocation(),
      pathname,
      search,
      key: String(++entry),
      state: options?.state,
    })
  })
  await registry.configure([
    workspaces,
    contribute(workspaceAreasFacet, () => homeComposerArea),
    home,
    projects,
    provide(routerService, router),
  ])
  const controller = homeWorkspaceFor(registry)
  const disconnect = controller.connect()
  onTestFinished(disconnect)
  const tabs = registry.required(workspaceTabsService)
  const original = tabs.items.peek()[0]
  expect(tabs.selection.peek()?.workspace.id).toBe('home.dashboard')
  const search = librarySearch(registry)
  search.setQuery('Gear')
  const layout = area('cad', 'global')
  tabs.selection.peek()?.arrangement.set(layout)

  const user = userEvent.setup()
  render(
    <LibraryFilter selected={new Set()} libraries={[]} onToggle={vi.fn()} />
  )
  await user.click(screen.getByRole('button', { name: 'Filter libraries' }))
  await user.click(
    await screen.findByRole('button', { name: 'Manage Libraries...' })
  )
  const [, libraries] = tabs.items.peek()
  expect(tabs.items.peek()).toHaveLength(2)
  expect(tabs.activeId.peek()).toBe(libraries.id)
  expect(tabs.selection.peek()?.arrangement.get()).toEqual(
    area('home.libraries', 'global')
  )
  expect(libraries).toMatchObject({ scope: 'global', label: 'Libraries' })
  expect(
    tabs.selection.peek()?.options.filter(({ label }) => label === 'Libraries')
  ).toHaveLength(1)
  expect(search.query).toBe('')
  await router.navigate(original.href, { state: historyForTab(original) })
  expect(tabs.activeId.peek()).toBe(original.id)
  expect(tabs.selection.peek()?.workspace.id).toBe('home.dashboard')
  expect(tabs.selection.peek()?.arrangement.get()).toEqual(layout)
  expect(search.query).toBe('Gear')
  expect(tabs.items.peek()).toHaveLength(2)
})

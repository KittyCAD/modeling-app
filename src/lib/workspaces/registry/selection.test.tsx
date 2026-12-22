import { HomeWorkspace } from '@src/lib/home/HomeWorkspace'
import {
  act,
  render,
  screen,
  cleanup,
  fireEvent,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useSignals } from '@preact/signals-react/runtime'
import { Registry, contribute, provide, slot } from 'plankton'
import { afterEach, expect, it, onTestFinished } from 'vitest'
import { createTestSettings } from '@src/lib/kcl/testFixtures'
import { homeWorkspaceFor } from '@src/lib/home/registry/workspace'
import { createSettings } from '@src/lib/settings/initialSettings'
import {
  settingsFacet,
  settingsService,
} from '@src/registry/contracts/settings'
import { routerService } from '@src/registry/contracts/router'
import { commandsFacet } from '@src/registry/contracts/commands'
import { createRouterRegistryService } from '@src/registry/extensions/router'
import workspaces from '@src/lib/workspaces/registry'
import {
  workspaceAreasFacet,
  workspaceDefinitionsFacet,
  workspaceTabsService,
} from '@src/lib/workspaces/registry/contract'
import userFeatures from '@src/registry/extensions/userFeatures'
import { area, homePreview, libraryView } from '@src/lib/workspaces/presets'
import { createArrangement } from '@src/lib/workspaces/layout'
import { homeComposerArea } from '@src/lib/zookeeper/registry/area'

afterEach(cleanup)

it('keeps Libraries available when Home becomes the startup workspace', async () => {
  await using registry = new Registry()
  const router = createRouterRegistryService()
  router.setLocation({ ...router.getLocation(), pathname: '/home' })
  const features = slot(userFeatures)
  await registry.configure([
    workspaces,
    features,
    contribute(workspaceAreasFacet, () => homeComposerArea),
    provide(routerService, router),
  ])
  const disconnect = homeWorkspaceFor(registry).connect()
  const { selection } = registry.required(workspaceTabsService)
  const libraries = () =>
    selection.value?.options.filter((option) => option.id === libraryView.id)
  expect(selection.value?.workspace).toEqual(libraryView)
  expect(libraries()).toEqual([libraryView])

  await registry.replace(features, [])
  expect(selection.value?.workspace.id).toBe('home.dashboard')
  expect(libraries()).toEqual([libraryView])
  disconnect()
})

it.each([
  ['home', 'home.dashboard', 'libraries'],
  ['libraries', 'home.library', 'home'],
] as const)(
  'opens %s regardless of rollout and keeps the current tab stable',
  async (initial, expected, next) => {
    await using registry = new Registry()
    const router = createRouterRegistryService()
    router.setLocation({ ...router.getLocation(), pathname: '/home' })
    const settings = createTestSettings()
    await registry.configure([
      workspaces,
      initial === 'home' ? userFeatures : [],
      contribute(workspaceAreasFacet, () => homeComposerArea),
      provide(settingsService, settings),
      provide(routerService, router),
    ])
    const context = createSettings(registry.get(settingsFacet))
    const startup = context.layout.startupWorkspace
    expect(startup.current).toBe('automatic')
    expect(startup.hideOnLevel).toBe('project')
    startup.user = initial
    settings.current.value = context
    const disconnect = homeWorkspaceFor(registry).connect()
    const { selection } = registry.required(workspaceTabsService)
    expect(selection.value?.workspace.id).toBe(expected)
    startup.user = next
    settings.current.value = { ...context }
    expect(selection.value?.workspace.id).toBe(expected)
    router.setLocation({ ...router.getLocation(), search: '?workspace=design' })
    expect(selection.value?.workspace.id).toBe('design')
    router.setLocation({
      ...router.getLocation(),
      search: '',
      pathname: '/library/personal',
    })
    expect(selection.value?.workspace.id).toBe('home.library')
    disconnect()
  }
)

it('falls back to Libraries when the Home composer is unavailable', async () => {
  await using registry = new Registry()
  const router = createRouterRegistryService()
  router.setLocation({ ...router.getLocation(), pathname: '/home' })
  const composer = slot([])
  await registry.configure([
    workspaces,
    composer,
    provide(routerService, router),
  ])
  const disconnect = homeWorkspaceFor(registry).connect()
  const { selection } = registry.required(workspaceTabsService)
  const libraries = selection.value
  expect(libraries?.workspace.id).toBe('home.library')

  await registry.replace(composer, [
    contribute(workspaceAreasFacet, () => homeComposerArea),
  ])
  expect(selection.value?.workspace.id).toBe('home.dashboard')
  await registry.replace(composer, [])
  expect(selection.value?.arrangement).toBe(libraries?.arrangement)
  disconnect()
})

it('edits the active Home layout through Settings without mounting a header or an Area', async () => {
  const registry = new Registry()
  const settings = createTestSettings()
  const router = createRouterRegistryService()
  const id = 'user.global.reading'
  router.setLocation({
    ...router.getLocation(),
    pathname: '/home',
    search: '?workspace=' + id,
  })
  await registry.configure([
    workspaces,
    contribute(workspaceDefinitionsFacet, () => ({
      workspace: {
        ...homePreview,
        id: 'shared.file.layout',
        globalId: undefined,
        label: 'Team layout',
      },
    })),
    provide(settingsService, settings),
    provide(routerService, router),
  ])
  onTestFinished(() => registry.dispose())
  const context = createSettings(registry.get(settingsFacet))
  settings.current.value = context
  const field = context.layout.workspaces
  field.user = [
    {
      id,
      label: 'Reading',
      defaultVersion: 1,
      defaultScope: 'global',
      layout: area('home.libraries', 'global'),
    },
  ]
  const disconnect = homeWorkspaceFor(registry).connect()
  const tabs = registry.required(workspaceTabsService)
  const current = tabs.selection.value
  if (!current) throw new Error('Home did not select a Workspace')
  expect(current.workspace.label).toBe('Reading')
  const revised = area('home.welcome', 'global')
  current.arrangement.set(revised)
  function Editor() {
    useSignals()
    const Component = field.Component
    if (!Component) throw new Error('Missing editor')
    return (
      <Component
        registry={registry}
        value={field.currentSignal.value}
        updateValue={(value) => {
          field.user = value
        }}
        settingsContext={context}
        settingsLevel="user"
        category="layout"
        settingName="workspaces"
      />
    )
  }
  const user = userEvent.setup()
  render(<Editor />)
  expect(screen.getAllByRole('listitem')).toHaveLength(1)
  const personal = screen.getByRole('list', { name: 'User Workspaces' })
  expect(
    within(personal).getByRole('listitem', { current: true })
  ).toHaveTextContent('Reading')
  expect(screen.queryByText('Team layout')).toBeNull()
  await user.click(screen.getByRole('button', { name: 'Edit' }))
  const input = screen.getByLabelText('Edit Workspace')
  await user.clear(input)
  await user.type(input, 'Browsing')
  const follow = screen.getByRole('checkbox', {
    name: 'Keep this Workspace when selecting projects and files',
  })
  expect(follow).not.toBeChecked()
  await user.click(follow)
  await user.click(screen.getByRole('button', { name: 'Update default' }))
  await user.click(screen.getByRole('button', { name: 'Save changes' }))
  expect(field.user).toMatchObject([
    {
      id,
      label: 'Browsing',
      layout: revised,
      scopes: ['global', 'project', 'file'],
    },
  ])
  expect(tabs.selection.value?.arrangement).toBe(current.arrangement)
  await user.click(screen.getByRole('button', { name: 'Edit' }))
  expect(
    screen.getByRole('checkbox', {
      name: 'Keep this Workspace when selecting projects and files',
    })
  ).toBeChecked()
  cleanup()
  disconnect()
  expect(tabs.selection.value).toBeUndefined()
})

it('offers Arrange immediately after returning Home, before any Area reads the selection', async () => {
  await using registry = new Registry()
  const router = createRouterRegistryService()
  router.setLocation({ ...router.getLocation(), pathname: '/home' })
  await registry.configure([workspaces, provide(routerService, router)])
  const disconnect = homeWorkspaceFor(registry).connect()
  const arrange = () =>
    registry
      .get(commandsFacet)
      .find((command) => command.id === 'workspaces.arrange')
  const command = arrange()
  if (!command) throw new Error('No Arrange command on Home')
  await command.onSubmit({})
  expect(
    registry
      .required(workspaceTabsService)
      .selection.peek()
      ?.arrangement.arranging.peek()
  ).toBe(true)
  router.setLocation({
    ...router.getLocation(),
    key: 'api',
    search: '?workspace=api',
  })
  expect(arrange()?.disabled).toBe(false)
  disconnect()
  expect(arrange()).toBeUndefined()
})

it('only carries an Area to the selected destination once, even if the URL gains a file', async () => {
  await using registry = new Registry()
  const router = createRouterRegistryService()
  await registry.configure([workspaces, provide(routerService, router)])
  const tabs = registry.required(workspaceTabsService)
  const target = tabs.requestArea(
    '/project/one?workspace=home.preview',
    'zookeeper.recent',
    { keepVisibleIn: 'home.preview' }
  )
  const route = {
    ...router.getLocation(),
    pathname: '/project/one',
    search: '?workspace=home.preview&file=main.kcl',
    state: { workspaceTabId: 'home', revealArea: target },
  }
  const arrangement = createArrangement(homePreview)
  tabs.visitHome('/home')
  tabs.connectSelection(() => ({
    tabId: 'home',
    workspace: homePreview,
    arrangement,
    select: () => {},
    options: [homePreview],
  }))
  router.setLocation({ ...route, pathname: '/project/two' })
  expect(tabs.areaRequest(arrangement)).toBeUndefined()
  router.setLocation(route)
  const stale = tabs.areaRequest(arrangement)
  router.setLocation({
    ...route,
    state: { ...route.state, workspaceTabId: 'other' },
  })
  expect(stale?.consume()).toBe(false)
  expect(tabs.areaRequest(arrangement)).toBeUndefined()
  router.setLocation(route)
  expect(tabs.areaRequest(arrangement)?.consume()).toBe(true)
  expect(tabs.areaRequest(arrangement)).toBeUndefined()
})

it('waits for a compatible contribution on the destination tab and consumes its request once', async () => {
  await using registry = new Registry()
  const router = createRouterRegistryService()
  const extra = slot([])
  const welcome = contribute(workspaceAreasFacet, () => ({
    id: 'home.libraries',
    label: 'Libraries',
    icon: 'folder' as const,
    scope: 'global' as const,
    Component: () => null,
  }))
  await registry.configure([
    workspaces,
    welcome,
    extra,
    provide(routerService, router),
  ])
  const tabs = registry.required(workspaceTabsService)
  onTestFinished(() => localStorage.removeItem('zds.workspace.home'))
  const href = '/home?workspace=home'
  const request = tabs.requestArea(href, 'late')
  const state = { workspaceTabId: 'home:requested', revealArea: request }
  router.setLocation({
    ...router.getLocation(),
    pathname: '/home',
    search: '?workspace=home',
    state,
  })
  const controller = homeWorkspaceFor(registry)
  const view = render(<HomeWorkspace controller={controller} header={null} />)
  const late = contribute(workspaceAreasFacet, () => ({
    scope: 'project' as const,
    id: 'late',
    icon: 'folder' as const,
    label: 'Late',
    Unbound: () => <p>Choose a source</p>,
    Component: () => null,
  }))
  expect(screen.queryByText('Choose a source')).toBeNull()
  await act(async () => {
    await registry.replace(extra, [late])
  })
  expect(await screen.findByText('Choose a source')).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'Collapse Late' }))
  await act(async () => {
    await registry.replace(extra, [])
  })
  await act(async () => {
    await registry.replace(extra, [late])
  })
  expect(
    await screen.findByRole('button', { name: 'Expand Late' })
  ).toBeVisible()
  view.unmount()
})

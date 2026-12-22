import viewer from '@src/lib/viewer/registry'
import { projectAreas } from '@src/lib/designAreas/registry'
import { useMemo } from 'react'
import { homeWorkspaceFor } from '@src/lib/home/registry/workspace'
import { useSignals } from '@preact/signals-react/runtime'
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react'
import { contribute, provide, Registry, slot } from 'plankton'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { homeComposerArea } from '@src/lib/zookeeper/registry/area'
import home from '@src/lib/home/registry'
import { signal } from '@preact/signals-core'
import {
  authService,
  type AuthRegistryService,
} from '@src/lib/auth/registry/contract'
import { createTestSettings } from '@src/lib/kcl/testFixtures'
import { createSettings } from '@src/lib/settings/initialSettings'
import {
  settingsFacet,
  settingsService,
} from '@src/registry/contracts/settings'
import { area } from '@src/lib/workspaces/presets'
import { createArrangement, leaves } from '@src/lib/workspaces/layout'
import {
  isDesignDraft,
  historyForTab,
  settingsReturnDestination,
} from '@src/lib/workspaces/tabs'
import { createRouteCommands } from '@src/lib/commandBarConfigs/routeCommandConfig'
import { HOME_COMMAND_SCOPE } from '@src/registry/contracts/commands'
import workspaces from '@src/lib/workspaces/registry'
import {
  type AreaContribution,
  workspaceAreasFacet,
  workspaceTabsService,
} from '@src/lib/workspaces/registry/contract'
import { HomeWorkspace } from '@src/lib/home/HomeWorkspace'
import { routerService } from '@src/registry/contracts/router'
import homeProjects from '@src/registry/extensions/homeProjects'
import { createRouterRegistryService } from '@src/registry/extensions/router'
import { RouterServiceSync } from '@src/registry/extensions/router/RouterServiceSync'

let registry: Registry
const send = vi.fn()
vi.mock('@src/lib/boot', () => ({
  useApp: () => ({
    registry,
    auth: { useToken: () => undefined, useUser: () => undefined },
    settings: { useSettings: () => ({ app: { libraries: { current: [] } } }) },
    commands: {
      send,
      actor: { getSnapshot: () => ({ matches: () => false }) },
    },
    fileOperations: {},
  }),
}))
vi.mock('@src/lib/home/Libraries', () => ({
  default: () => <p>Project browser</p>,
}))
vi.mock('@src/components/Announcements', () => ({ Announcements: () => null }))
vi.mock('@src/lib/designAreas/Design', () => ({
  default: () => <div>Projects</div>,
}))
vi.mock('@src/lib/zookeeper/components/HomeComposer', () => ({
  HomeComposer: () => <textarea aria-label="Ask Zookeeper" />,
}))
vi.mock('@src/lib/wasm_lib_wrapper', () => ({}))

beforeEach(() => {
  localStorage.removeItem('zds.workspace.design')
  localStorage.removeItem('zds.workspace.home.dashboard')
  registry = new Registry()
})
afterEach(async () => {
  cleanup()
  await registry.dispose()
})

function Home() {
  useSignals()
  const controller = useMemo(() => homeWorkspaceFor(registry), [])
  return <HomeWorkspace controller={controller} header={null} />
}

async function setup() {
  const routes = createRouterRegistryService()
  const providers = slot([])
  await registry.configure([
    workspaces,
    home,
    homeProjects,
    viewer,
    projectAreas,
    contribute(workspaceAreasFacet, () => homeComposerArea),
    providers,
    provide(routerService, routes),
  ])
  const router = createMemoryRouter(
    [
      {
        path: '*',
        element: (
          <>
            <RouterServiceSync router={routes} />
            <Home />
          </>
        ),
      },
    ],
    { initialEntries: ['/home?workspace=home'] }
  )
  render(<RouterProvider router={router} />)
  await screen.findByRole('textbox', { name: 'Ask Zookeeper' })
  return { router, providers }
}

it('falls back to Home for the former Libraries link and keeps the composer available in Design', async () => {
  const { router } = await setup()
  const tabs = registry.required(workspaceTabsService)
  expect(tabs.selection.peek()?.workspace.id).toBe('home.dashboard')
  const composer = screen.getByRole('region', { name: 'Zookeeper' })
  expect(
    await within(composer).findByRole('textbox', { name: 'Ask Zookeeper' })
  ).toBeEnabled()
  expect(screen.queryByRole('region', { name: 'Libraries' })).toBeNull()

  await act(() => router.navigate('/home?workspace=design'))
  expect(screen.getByRole('button', { name: 'Expand Libraries' })).toBeVisible()
  expect(
    await screen.findByRole('textbox', { name: 'Ask Zookeeper' })
  ).toBeEnabled()
  expect(
    await screen.findByText('Select a supported 3D file to preview it.')
  ).toBeVisible()
})

it('tries Home from Welcome in the same Libraries tab and returns on Back', async () => {
  const { router } = await setup()
  const tabs = registry.required(workspaceTabsService)
  const href = '/home?workspace=home.library&sort_by=name'
  await act(() =>
    router.navigate(href, { state: { workspaceTabId: 'home:second' } })
  )
  const welcome = await screen.findByRole('region', { name: 'Welcome' })
  const ids = tabs.items.peek().map((tab) => tab.id)
  const sidebar = within(await within(welcome).findByRole('complementary'))
  const invitation = sidebar.getByRole('button', {
    name: 'Try the new layout',
  })
  expect(invitation).toHaveAccessibleDescription('NEW Meet the new Zoo Home')
  expect(sidebar.getAllByRole('button')[0]).toBe(invitation)
  fireEvent.click(invitation)
  expect(
    await screen.findByRole('textbox', { name: 'Ask Zookeeper' })
  ).toBeVisible()
  expect(tabs.activeId.peek()).toBe('home:second')
  expect(tabs.items.peek().map((tab) => tab.id)).toEqual(ids)
  expect(router.state.location.search).toBe('?sort_by=name')
  await act(() => router.navigate(-1))
  expect(
    await screen.findByRole('button', { name: /Try the new layout/ })
  ).toBeVisible()
  expect(tabs.activeId.peek()).toBe('home:second')
  expect(tabs.selection.peek()?.workspace.id).toBe('home.library')
})

async function setupInvitation() {
  const { router, providers } = await setup()
  const settings = createTestSettings()
  settings.current.value = createSettings(registry.get(settingsFacet))
  const startup = settings.current.value.layout.startupWorkspace
  startup.user = 'libraries'
  const save = vi.spyOn(settings, 'send').mockImplementation(() => {})
  const user = signal({ id: 'first' })
  await act(async () => {
    await registry.replace(providers, [
      provide(settingsService, settings),
      provide(authService, { user } as unknown as AuthRegistryService),
    ])
    await router.navigate('/home?workspace=home.library', {
      state: { workspaceTabId: 'home:second' },
    })
  })
  async function tryHome() {
    fireEvent.click(
      await screen.findByRole('button', { name: /Try the new layout/ })
    )
    await screen.findByRole('textbox', { name: 'Ask Zookeeper' })
  }
  return { router, startup, save, user, tryHome }
}

const startupPrompt = () =>
  screen.queryByRole('region', { name: 'Startup workspace' })

it('only changes the user startup setting when Make default is chosen', async () => {
  const { tryHome, save } = await setupInvitation()
  await tryHome()
  const accept = await screen.findByRole('button', { name: 'Make default' })
  expect(save).not.toHaveBeenCalled()
  fireEvent.click(accept)
  expect(save).toHaveBeenCalledExactlyOnceWith({
    type: 'set.layout.startupWorkspace',
    data: { level: 'user', value: 'home' },
  })
  expect(startupPrompt()).toBeNull()
  expect(registry.required(workspaceTabsService).activeId.value).toBe(
    'home:second'
  )
})

it.each(['Not now', 'Dismiss startup workspace prompt'])(
  'offers Home again on the next invitation after %s',
  async (name) => {
    const { tryHome, router, save } = await setupInvitation()
    await tryHome()
    fireEvent.click(await screen.findByRole('button', { name }))
    expect(startupPrompt()).toBeNull()
    await act(() => router.navigate(-1))
    await tryHome()
    expect(startupPrompt()).toBeVisible()
    expect(save).not.toHaveBeenCalled()
  }
)

it('expires the prompt on navigation without replaying it on Forward', async () => {
  const { tryHome, router } = await setupInvitation()
  await tryHome()
  expect(startupPrompt()).toBeVisible()
  await act(() => router.navigate(-1))
  expect(startupPrompt()).toBeNull()
  await act(() => router.navigate(1))
  expect(startupPrompt()).toBeNull()
})

it.each(['automatic', 'home'] as const)(
  'skips the prompt when %s already starts in Home',
  async (preference) => {
    const { tryHome, startup } = await setupInvitation()
    startup.user = preference
    await tryHome()
    expect(startupPrompt()).toBeNull()
  }
)

it('does not offer to change startup after an ordinary Home selection', async () => {
  await setupInvitation()
  const tabs = registry.required(workspaceTabsService)
  await act(async () => {
    await tabs.selection.peek()?.select('home.dashboard')
  })
  expect(tabs.selection.peek()?.workspace.id).toBe('home.dashboard')
  expect(startupPrompt()).toBeNull()
})

it('clears the prompt when the account changes', async () => {
  const { tryHome, user } = await setupInvitation()
  await tryHome()
  expect(startupPrompt()).toBeVisible()
  act(() => {
    user.value = { id: 'second' }
  })
  expect(startupPrompt()).toBeNull()
  act(() => {
    user.value = { id: 'first' }
  })
  expect(startupPrompt()).toBeNull()
})

it.each([
  ['home.library', false],
  ['design', false],
  ['design', true],
] as const)(
  'keeps the same tab and layout through User settings for %s (draft %s)',
  async (workspace, designDraft) => {
    const { router } = await setup()
    const tabs = registry.required(workspaceTabsService)
    const { RouteSettingsCommand } = createRouteCommands(
      registry.required(routerService),
      [HOME_COMMAND_SCOPE]
    )
    const tabId = 'home:second'
    const href = '/home?workspace=' + workspace + '&sort_by=name'
    await act(() =>
      router.navigate(href, { state: { workspaceTabId: tabId, designDraft } })
    )
    const arrangement = tabs.selection.peek()?.arrangement
    expect(arrangement).toBeDefined()
    function expectSameWorkspace() {
      expect(tabs.activeId.peek()).toBe(tabId)
      expect(tabs.selection.peek()?.workspace.id).toBe(workspace)
      expect(tabs.selection.peek()?.arrangement).toBe(arrangement)
    }

    await act(async () => {
      RouteSettingsCommand.onSubmit()
    })
    expect(router.state.location.pathname).toBe('/home/settings')
    expectSameWorkspace()
    const destination = settingsReturnDestination(tabs, router.state.location)
    expect(destination.href).toBe(href)
    await act(() =>
      router.navigate(destination.href, { state: destination.state })
    )
    expectSameWorkspace()
  }
)

it('isolates the draft tab and releases it when switching to another workspace', async () => {
  const { router } = await setup()
  const tabs = registry.required(workspaceTabsService)
  const href = '/home?workspace=design'
  const state = { workspaceTabId: 'home:draft', designDraft: true }
  await act(() => router.navigate(href, { state }))
  const tab = tabs.items.peek().find(isDesignDraft)
  if (!tab) throw new Error('Expected a Design draft')
  expect(historyForTab(tab)).toMatchObject(state)
  const workspace = tabs.selection.peek()
  if (!workspace) throw new Error('Expected a workspace')
  expect(leaves(workspace.arrangement.get())).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ areaId: 'zookeeper.recent', collapsed: false }),
      expect.objectContaining({ areaId: 'home.composer', collapsed: false }),
    ])
  )
  await act(async () => {
    await workspace.select('home.dashboard')
  })
  expect(tabs.items.peek().some(isDesignDraft)).toBe(false)
  await act(() => router.navigate(href, { state: { workspaceTabId: tab.id } }))
  const regular = tabs.selection.peek()?.arrangement
  expect(regular).not.toBe(workspace.arrangement)
  expect(regular && leaves(regular.get())).toContainEqual(
    expect.objectContaining({ areaId: 'zookeeper.recent', collapsed: true })
  )
  expect(localStorage.getItem('zds.workspace.design')).toBeNull()
})

it('keeps Recent Chats reachable without replacing the Home prompt', async () => {
  const { providers } = await setup()
  await act(async () => {
    await registry.replace(providers, [
      contribute(
        workspaceAreasFacet,
        (): AreaContribution => ({
          scope: 'global',
          id: 'zookeeper.recent',
          label: 'Recent Chats',
          icon: 'chat',
          Component: () => <div>History</div>,
        })
      ),
    ])
  })
  const prompt = screen.getByRole('textbox', { name: 'Ask Zookeeper' })
  expect(screen.queryByRole('region', { name: 'Recent Chats' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Expand Recent Chats' }))
  expect(await screen.findByText('History')).toBeVisible()
  expect(screen.getByRole('textbox', { name: 'Ask Zookeeper' })).toBe(prompt)
  fireEvent.click(screen.getByRole('button', { name: 'Collapse Recent Chats' }))
  expect(
    screen.getByRole('button', { name: 'Expand Recent Chats' })
  ).toBeVisible()
})

it('removes Project Drawer without changing the weights of its neighbors', () => {
  const composer = area('composer', 'global', 'home.composer')
  const jobs = area('jobs', 'global', 'manufacturing')
  const arrangement = createArrangement({
    id: 'custom',
    label: 'Custom',
    defaultVersion: 1,
    defaultScope: 'global',
    layout: {
      kind: 'split',
      id: 'saved',
      direction: 'horizontal',
      sizes: [35, 20, 45],
      children: [composer, area('zookeeper.projectDrawer', 'global'), jobs],
    },
  })
  expect(arrangement.get()).toMatchObject({
    sizes: [35, 45],
    children: [composer, jobs],
  })
})

it('opens Projects when a saved workspace contained only Project Drawer', () => {
  const arrangement = createArrangement({
    id: 'drawer-only',
    label: 'Custom',
    defaultVersion: 1,
    defaultScope: 'global',
    layout: area('drawer', 'global', 'zookeeper.projectDrawer'),
  })
  expect(arrangement.get()).toEqual(area('drawer', 'global', 'cad'))
})

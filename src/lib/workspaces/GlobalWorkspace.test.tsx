import { homeInvitation } from '@src/lib/home/registry/contract'
import { createTestSettings } from '@src/lib/kcl/testFixtures'
import { createSettings } from '@src/lib/settings/initialSettings'
import {
  settingsFacet,
  settingsService,
} from '@src/registry/contracts/settings'
import { jobNavigation } from '@src/lib/manufacturing/navigation'
import { testNavigation, TestView } from '@src/test-setup/navigation'
import viewer from '@src/lib/viewer/registry'
import { projectAreas } from '@src/lib/designAreas/registry'
import {
  GlobalWorkspace,
  globalWorkspaceFor,
} from '@src/test-setup/globalWorkspace'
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
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { homeComposerArea } from '@src/lib/zookeeper/registry/area'
import home from '@src/lib/home/registry'
import { area } from '@src/lib/workspaces/presets'
import { createArrangement, leaves } from '@src/lib/workspaces/layout'
import {
  isDesignDraft,
  historyForTab,
  selectedResource,
} from '@src/lib/workspaces/tabs'
import { switchWorkspace } from '@src/lib/workspaces/workspaceSwitch'
import workspaces from '@src/lib/workspaces/registry'
import {
  type AreaContribution,
  navigationFacet,
  workspaceAreasFacet,
  workspaceTabsService,
} from '@src/lib/workspaces/registry/contract'
import { routerService } from '@src/lib/navigation/registry/contract'
import homeProjects from '@src/registry/extensions/homeProjects'
import { createNavigationService } from '@src/lib/navigation/registry/service'

let registry: Registry
const send = vi.fn()
vi.mock('@src/lib/boot', () => ({
  useApp: () => ({ registry, commands: { send }, fileOperations: {} }),
}))
vi.mock('@src/lib/home/Libraries', () => ({
  default: () => <p>Project browser</p>,
}))
vi.mock('@src/lib/home/Welcome', () => ({ default: () => <p>Welcome</p> }))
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
  const controller = globalWorkspaceFor(registry)
  return <GlobalWorkspace controller={controller} />
}

async function setup() {
  const routes = createNavigationService()
  const providers = slot([])
  await registry.configure([
    workspaces,
    home,
    homeProjects,
    contribute(navigationFacet, () => jobNavigation),
    viewer,
    projectAreas,
    contribute(workspaceAreasFacet, () => homeComposerArea),
    providers,
    provide(routerService, routes),
  ])
  const router = testNavigation(
    [
      {
        path: '*',
        element: (
          <>
            <Home />
          </>
        ),
      },
    ],
    { initialEntries: ['/home?workspace=home'] }
  )
  render(<TestView service={routes} router={router} />)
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

it('returns to the same chat draft through layout history without claiming a different tab', async () => {
  const { router } = await setup()
  const tabs = registry.required(workspaceTabsService)
  const href = '/home?workspace=design'
  const state = { workspaceTabId: 'home:draft', designDraft: true }
  await act(() => router.navigate(href, { state }))
  const draft = tabs.selection.peek()!.arrangement
  await act(async () => {
    void switchWorkspace(tabs.selection, 'home.dashboard')
  })
  const home = tabs.selection.peek()!.arrangement
  await vi.waitFor(() => expect(home.canUndo()).toBe(true))
  await act(async () => home.undo())
  expect(tabs.selection.peek()?.arrangement).toBe(draft)
  expect(router.entry.state).toMatchObject(state)
  await vi.waitFor(() => expect(draft.canRedo()).toBe(true))
  await act(async () => draft.redo())
  expect(tabs.selection.peek()?.arrangement).toBe(home)
  await vi.waitFor(() => expect(home.canUndo()).toBe(true))

  await act(() =>
    router.navigate(href, {
      state: { ...state, workspaceTabId: 'home:other' },
    })
  )
  await act(() =>
    router.navigate('/home', {
      state: { workspaceTabId: state.workspaceTabId },
    })
  )
  expect(tabs.selection.peek()?.arrangement).toBe(home)
  expect(home.canUndo()).toBe(false)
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

it('keeps a job selected when its navigation provider is disabled', async () => {
  const { router } = await setup()
  await act(() => router.navigate('/home?job=missing'))
  expect(screen.getByRole('status').textContent).toBe(
    'This job is unavailable. Manufacturing is disabled.'
  )
  expect(router.entry.search).toBe('?job=missing')
  fireEvent.click(screen.getByRole('link', { name: 'Open Home' }))
  expect(router.entry.search).toBe('')
  expect(screen.queryByText(/This job is unavailable/)).toBeNull()
})

it('keeps Home under Telemetry and releases its composer when a project takes over', async () => {
  const { router } = await setup()
  await act(() => router.navigate('/home/telemetry'))
  expect(screen.getByRole('textbox', { name: 'Ask Zookeeper' })).toBeVisible()
  await act(() => router.navigate('/project/new?workspace=modeling'))
  expect(screen.queryByRole('textbox', { name: 'Ask Zookeeper' })).toBeNull()
  expect(
    registry.required(workspaceTabsService).selection.peek()
  ).toBeUndefined()
})

it('keeps the selected library and sort on its tab across workspace changes', async () => {
  const { router } = await setup()
  const tabs = registry.required(workspaceTabsService)
  await act(() => router.navigate('/home?library=team%2Fa%252Fb&sort_by=name'))
  const initial = tabs.selection.peek()
  expect(initial?.workspace.id).toBe('home.library')
  expect(selectedResource(tabs)).toMatchObject({
    kind: 'library',
    id: 'team/a%2Fb',
  })
  await act(async () => {
    await initial?.select('design')
  })
  expect(tabs.selection.peek()?.tabId).toBe(initial?.tabId)
  expect(tabs.selection.peek()?.workspace.id).toBe('design')
  expect(selectedResource(tabs)?.id).toBe('team/a%2Fb')
  await act(async () => {
    await tabs.selection.peek()?.select('home.library')
  })
  expect(router.entry.search).toBe('?library=team%2Fa%252Fb&sort_by=name')
  await act(() => router.navigate('/home'))
  expect(selectedResource(tabs)).toBeUndefined()
})

it.each(['library=', 'library=a&library=b', 'library=a&job=b'])(
  'keeps an ambiguous or invalid selection unavailable for %s',
  async (query) => {
    const { router } = await setup()
    await act(() => router.navigate('/home?' + query))
    expect(
      selectedResource(registry.required(workspaceTabsService))
    ).toMatchObject({ kind: 'unavailable', id: null })
    expect(screen.getByRole('status')).toBeVisible()
    expect(router.entry.search).toBe('?' + query)
  }
)

it('offers Home only after an invitation commits and never replays the prompt', async () => {
  const { router, providers } = await setup()
  const settings = createTestSettings()
  const context = createSettings(registry.get(settingsFacet))
  settings.current.value = context
  context.layout.startupWorkspace.user = 'home.library'
  const save = vi.spyOn(settings, 'send').mockImplementation(() => {})
  await act(async () => {
    await registry.replace(providers, [provide(settingsService, settings)])
    await router.navigate('/home?workspace=home.library')
  })
  const tabs = registry.required(workspaceTabsService)
  const invitation = registry.required(homeInvitation)
  const tabId = tabs.activeId.peek()
  expect(invitation.prompt.value).toBeUndefined()
  await act(async () => {
    await invitation.tryHome(tabs.selection.peek()!)
  })
  expect(tabs.activeId.peek()).toBe(tabId)
  expect(tabs.selection.peek()?.workspace.id).toBe('home.dashboard')
  expect(invitation.prompt.value).toBeDefined()
  context.layout.startupWorkspace.user = 'design'
  expect(invitation.prompt.value).toBeUndefined()
  context.layout.startupWorkspace.user = 'home.library'
  await act(() => router.navigate(-1))
  await act(() => router.navigate(1))
  expect(invitation.prompt.value).toBeUndefined()
  await act(() => router.navigate(-1))
  await act(async () => {
    await invitation.tryHome(tabs.selection.peek()!)
  })
  invitation.prompt.value?.dismiss()
  expect(save).not.toHaveBeenCalled()
  await act(() => router.navigate(-1))
  await act(async () => {
    await invitation.tryHome(tabs.selection.peek()!)
  })
  invitation.prompt.value?.makeDefault()
  expect(save).toHaveBeenCalledExactlyOnceWith({
    type: 'set.layout.startupWorkspace',
    data: { level: 'user', value: 'home.dashboard' },
  })
})

it('captures the mounted layout without also sliding the workspace', async ({
  onTestFinished,
}) => {
  await setup()
  const tabs = registry.required(workspaceTabsService)
  const animate = vi.spyOn(HTMLElement.prototype, 'animate')
  const skipTransition = vi.fn()
  const start = vi.fn(({ update }: { update: () => Promise<void> }) => {
    const updateCallbackDone = Promise.resolve().then(update)
    return { ready: updateCallbackDone, updateCallbackDone, skipTransition }
  })
  const original = Object.getOwnPropertyDescriptor(
    document,
    'startViewTransition'
  )
  onTestFinished(() => {
    animate.mockRestore()
    vi.unstubAllGlobals()
    if (original)
      Object.defineProperty(document, 'startViewTransition', original)
    else Reflect.deleteProperty(document, 'startViewTransition')
  })
  vi.stubGlobal('CSS', { ...globalThis.CSS, supports: () => true })
  Object.defineProperty(document, 'startViewTransition', {
    configurable: true,
    value: start,
  })
  await act(async () => {
    void switchWorkspace(tabs.selection, 'design')
  })
  await vi.waitFor(() =>
    expect(tabs.selection.peek()?.arrangement.canUndo()).toBe(true)
  )
  expect(start).toHaveBeenCalledWith(
    expect.objectContaining({ types: ['workspace-switch'] })
  )
  expect(skipTransition).not.toHaveBeenCalled()
  const tiles = document.querySelectorAll<HTMLElement>('[data-workspace-tile]')
  const names = Array.from(tiles, (tile) =>
    tile.style.getPropertyValue('--workspace-area-name')
  )
  expect(names.length).toBeGreaterThan(1)
  expect(names).not.toContain('')
  expect(new Set(names).size).toBe(names.length)
  expect(animate.mock.contexts).not.toContain(
    document.querySelector('[data-layout-surface]')
  )
})

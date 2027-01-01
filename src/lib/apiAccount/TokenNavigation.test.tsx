import { selectionEntry } from '@src/lib/navigation/selection'
import { testNavigation, TestView } from '@src/test-setup/navigation'
import { signal } from '@preact/signals-core'
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { contribute, provide, Registry, slot } from 'plankton'
import { afterEach, expect, it, vi } from 'vitest'
import { interfaceArea } from '@src/lib/apiAccount/registry/interface'
import { commandsFacet } from '@src/registry/contracts/commands'
import api from '@src/lib/apiAccount/registry'
import {
  authService,
  type AuthRegistryService,
} from '@src/lib/auth/registry/contract'
import {
  GlobalWorkspace,
  globalWorkspaceFor,
} from '@src/test-setup/globalWorkspace'
import { area } from '@src/lib/workspaces/presets'
import workspaces from '@src/lib/workspaces/registry'
import homeAreas from '@src/lib/home/registry'
import {
  type AreaContribution,
  workspaceAreasFacet,
  workspaceTabsService,
} from '@src/lib/workspaces/registry/contract'
import { WorkspaceTabs } from '@src/lib/workspaces/WorkspaceTabs'
import { routerService } from '@src/lib/navigation/registry/contract'
import { createNavigationService } from '@src/lib/navigation/registry/service'

let registry: Registry
vi.mock('@src/lib/boot', () => ({ useApp: () => ({ registry }) }))
vi.mock('@src/lib/wasm_lib_wrapper', () => ({}))
vi.mock('@src/lib/kcClient', async () => {
  const { Client } = await import('@kittycad/lib')
  return { createKCClient: () => new Client({ fetch: globalThis.fetch }) }
})

afterEach(async () => {
  cleanup()
  await registry.dispose()
  vi.unstubAllGlobals()
  localStorage.removeItem('zds.workspace.api')
  localStorage.removeItem('zds.workspace.home.dashboard')
})

const example = {
  id: 'key-1',
  token: 'example-only-1234',
  created_at: '2026-01-01',
  is_valid: true,
}
const click = (name: string) =>
  fireEvent.click(screen.getByRole('button', { name }))

async function setup() {
  registry = new Registry()
  const routes = createNavigationService()
  const user = signal<{ id: string } | undefined>({ id: 'example' })
  const pending = Promise.withResolvers<Response>()
  let active = false
  let posts = 0
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (url.includes('/user/api-tokens')) {
      if (init?.method === 'POST') {
        posts++
        return pending.promise
      }
      if (init?.method === 'DELETE') {
        active = false
        return new Response(null, { status: 204 })
      }
      return Response.json({ items: active ? [example] : [] })
    }
    return Response.json({ items: [] })
  })
  await registry.configure([
    workspaces,
    homeAreas,
    api,
    provide(routerService, routes),
    provide(authService, {
      user,
      isLoggedIn: signal(true),
      token: signal('test'),
    } as unknown as AuthRegistryService),
  ])
  const tabs = registry.required(workspaceTabsService)
  const controller = globalWorkspaceFor(registry)
  const router = testNavigation(
    [
      {
        path: '*',
        element: (
          <>
            <WorkspaceTabs />
            <GlobalWorkspace controller={controller} />
          </>
        ),
      },
    ],
    { initialEntries: ['/home?workspace=home.dashboard'] }
  )
  const { container } = render(<TestView service={routes} router={router} />)
  const view = within(container)
  const create = async () => {
    fireEvent.click(
      await screen.findByRole('button', { name: 'Create an API Token' })
    )
    await screen.findByLabelText('Token label')
    await waitFor(() =>
      expect(screen.getByText('Generate token')).toBeEnabled()
    )
  }
  await create()
  const id = tabs.activeId.peek()
  const visit = async (name: string) => {
    const nav = view.getByRole('navigation', { name: 'Workspace tabs' })
    const link = within(nav).getAllByRole('link', { name })[0]
    fireEvent.click(link)
    await waitFor(() => expect(link).toHaveAttribute('aria-current', 'page'))
  }
  return {
    create,
    view,
    tabs,
    id,
    router,
    user,
    openAnother: () =>
      act(() =>
        router.navigate('/home?workspace=api', {
          state: { workspaceTabId: 'home:second' },
        })
      ),
    home: () => visit('Home'),
    back: () => visit('Interface'),
    posts: () => posts,
    finish: async () => {
      active = true
      await act(async () => pending.resolve(Response.json(example)))
    },
  }
}

it('consumes Create once, keeps the tab and other parameters, and accepts a fresh shortcut', async () => {
  const flow = await setup()
  expect(flow.router.entry.search).toBe('?workspace=api')
  expect(flow.router.entry.state).toEqual({ workspaceTabId: flow.id })
  click('Cancel')
  await flow.home()
  await flow.back()
  expect(screen.queryByLabelText('Token label')).toBeNull()
  expect(flow.router.entry.search).toBe('?workspace=api')
  expect(flow.tabs.activeId.peek()).toBe(flow.id)
  expect(flow.posts()).toBe(0)
  await act(() =>
    flow.router.navigate('/home?workspace=api&guide=cli', {
      state: { workspaceTabId: flow.id },
    })
  )
  await flow.home()
  await flow.create()
  expect(flow.router.entry.search).toBe('?workspace=api&guide=cli')
  expect(screen.getByLabelText('Token label')).toHaveFocus()
  expect(flow.tabs.items.peek()).toHaveLength(2)
})

it.each(['before', 'after'])(
  'keeps a key only in its original tab when leaving %s the response',
  async (timing) => {
    const flow = await setup()
    click('Generate token')
    if (timing === 'after') await flow.finish()
    await flow.home()
    if (timing === 'before') await flow.finish()
    expect(screen.queryByText(example.token)).toBeNull()
    await flow.back()
    expect(await screen.findByText(example.token)).toBeVisible()
    expect(screen.getByText('Copy token')).toHaveFocus()
    expect(JSON.stringify(flow.router.entry)).not.toContain(example.token)
    expect(JSON.stringify(localStorage)).not.toContain(example.token)
    expect(JSON.stringify(sessionStorage)).not.toContain(example.token)
    click('Done')
    await flow.home()
    await flow.back()
    expect(await screen.findByText('****1234')).toBeVisible()
    expect(screen.queryByLabelText('Token label')).toBeNull()
    expect(screen.queryByText(example.token)).toBeNull()
    expect(flow.posts()).toBe(1)
  }
)

it('only opens the first visible token pane and synchronizes the masked lists', async () => {
  localStorage.setItem(
    'zds.workspace.api',
    JSON.stringify({
      version: 3,
      workspace: 'api',
      defaultVersion: 3,
      root: {
        kind: 'split',
        id: 'api',
        direction: 'horizontal',
        sizes: [25, 40, 35],
        children: [
          area('a', 'global', 'api.tokens', true),
          area('b', 'global', 'api.tokens'),
          area('c', 'global', 'api.tokens'),
        ],
      },
    })
  )
  const flow = await setup()
  expect(screen.getByLabelText('Token label')).toHaveFocus()
  expect(
    screen.getAllByRole('region', { name: 'API tokens' })[0]
  ).toContainElement(screen.getByLabelText('Token label'))
  click('Generate token')
  await flow.finish()
  expect(await screen.findByText(example.token)).toBeVisible()
  await waitFor(() => expect(screen.getAllByText('****1234')).toHaveLength(2))
  fireEvent.click(screen.getAllByText('Revoke')[1])
  click('Confirm revocation')
  await waitFor(() =>
    expect(screen.getAllByText('No apps have a key yet.')).toHaveLength(2)
  )
  expect(screen.queryByText(example.token)).toBeNull()
  expect(flow.posts()).toBe(1)
})

it('drops pending results when the user signs out, even after signing back in', async () => {
  const flow = await setup()
  click('Generate token')
  await flow.home()
  await act(async () => {
    flow.user.value = undefined
  })
  await flow.finish()
  await act(async () => {
    flow.user.value = { id: 'example' }
  })
  await flow.back()
  expect(await screen.findByText('****1234')).toBeVisible()
  expect(screen.queryByText(example.token)).toBeNull()
})

it('keeps generation pending on return and prevents a second submission', async () => {
  const flow = await setup()
  click('Generate token')
  await flow.home()
  await flow.back()
  const pending = await screen.findByRole('button', { name: 'Generating...' })
  expect(pending).toBeDisabled()
  expect(screen.getByText('Cancel')).toBeDisabled()
  fireEvent.click(pending)
  await flow.finish()
  expect(await screen.findByText(example.token)).toBeVisible()
  expect(flow.posts()).toBe(1)
})

it('keeps the one-time view out of another Interface tab and clears it when its tab closes', async () => {
  const flow = await setup()
  click('Generate token')
  await flow.finish()
  expect(await screen.findByText(example.token)).toBeVisible()
  await flow.openAnother()
  expect(flow.tabs.activeId.peek()).not.toBe(flow.id)
  expect(await screen.findByText('****1234')).toBeVisible()
  expect(screen.queryByText(example.token)).toBeNull()
  await flow.back()
  expect(await screen.findByText(example.token)).toBeVisible()
  await act(() => flow.tabs.closeTab(flow.id))
  await act(() =>
    flow.router.navigate('/home?workspace=api', {
      state: { workspaceTabId: flow.id },
    })
  )
  expect(await screen.findByText('****1234')).toBeVisible()
  expect(screen.queryByText(example.token)).toBeNull()
})

it('opens the existing Interface workspace without starting token creation', async () => {
  const flow = await setup()
  click('Cancel')
  await flow.home()
  expect(
    screen.getByText('Automate CAD with Zoo’s APIs, MCP, and CLI.')
  ).toBeVisible()
  expect(
    screen.getByRole('button', { name: 'Create an API Token' })
  ).toBeVisible()
  expect(screen.queryByRole('button', { name: 'Manage API Tokens' })).toBeNull()
  click('Interface Workspace')
  await screen.findByRole('button', { name: 'Get API Token' })
  expect(screen.queryByLabelText('Token label')).toBeNull()
  expect(flow.tabs.activeId.peek()).toBe(flow.id)
  expect(flow.tabs.items.peek()).toHaveLength(2)
  expect(flow.posts()).toBe(0)
})

function saveInterfaceShortcuts() {
  localStorage.setItem(
    'zds.workspace.home.dashboard',
    JSON.stringify({
      version: 3,
      workspace: 'home.dashboard',
      defaultVersion: 1,
      root: area('saved-shortcuts', 'global', 'interface'),
    })
  )
}

it('reuses the Interface tab for each saved shortcut without creating a key', async () => {
  saveInterfaceShortcuts()
  const flow = await setup()
  click('Cancel')
  for (const [label, pane, heading] of [
    ['Explore APIs', 'API reference'],
    ['Manage API Tokens', 'API tokens'],
    ['API Activity', 'API usage'],
    ['AI Assistant (MCP)', 'Integrations', 'Zoo MCP'],
    ['Terminal (CLI)', 'Integrations', 'Zoo CLI'],
    ['Editor Setup (LSP)', 'Integrations', 'KCL in VS Code'],
    ['Analytics', 'Analytics'],
  ]) {
    await flow.home()
    expect(screen.getByRole('region', { name: 'Interface' })).toBeVisible()
    expect(
      screen.queryByRole('button', { name: /Account Settings|Billing/ })
    ).toBeNull()
    fireEvent.click(flow.view.getByRole('button', { name: label }))
    const region = await screen.findByRole('region', { name: pane })
    await waitFor(() => expect(region).toHaveFocus())
    if (heading)
      expect(
        await screen.findByRole('heading', { name: heading })
      ).toBeVisible()
    expect(flow.tabs.activeId.peek()).toBe(flow.id)
    expect(flow.tabs.items.peek()).toHaveLength(2)
    expect(screen.queryByLabelText('Token label')).toBeNull()
  }
  expect(flow.posts()).toBe(0)
})

it('expands a saved guide pane without overwriting its siblings or targeting another copy', async () => {
  saveInterfaceShortcuts()
  const hidden = area('guide', 'global', 'api.integrations', true)
  const other = area('another', 'global', 'api.integrations', true)
  const tokens = area('keys', 'global', 'api.tokens')
  const root = {
    kind: 'split',
    id: 'user-layout',
    direction: 'horizontal',
    sizes: [31, 27, 42],
    children: [hidden, other, tokens],
  }
  localStorage.setItem(
    'zds.workspace.api',
    JSON.stringify({ version: 3, workspace: 'api', defaultVersion: 1, root })
  )
  const flow = await setup()
  click('Cancel')
  await flow.home()
  click('Terminal (CLI)')
  expect(await screen.findByRole('heading', { name: 'Zoo CLI' })).toBeVisible()
  expect(flow.tabs.selection.peek()?.arrangement.get()).toEqual({
    ...root,
    children: [{ ...hidden, collapsed: false }, other, tokens],
  })
  click('Expand Integrations')
  expect(await screen.findByRole('heading', { name: 'Zoo MCP' })).toBeVisible()
  expect(screen.getByRole('heading', { name: 'Zoo CLI' })).toBeVisible()
})

it('removes unavailable destinations and restores them when their area returns', async () => {
  registry = new Registry()
  const areas = slot([])
  const routes = createNavigationService()
  routes.commit({
    ...selectionEntry(routes.selection.peek()),
    pathname: '/home',
  })
  await registry.configure([
    workspaces,
    interfaceArea,
    areas,
    provide(routerService, routes),
  ])
  const area = registry
    .get(workspaceAreasFacet)
    .find((area) => area.id === 'interface')
  if (area?.scope !== 'global') throw new Error('Missing Interface')
  render(<area.Component config={{ intro: true }} />)
  await screen.findByText('Interface tools are unavailable.')
  expect(screen.queryByRole('button')).toBeNull()
  const integrations = contribute(
    workspaceAreasFacet,
    (): AreaContribution => ({
      id: 'api.integrations',
      scope: 'global',
      label: 'Integrations',
      icon: 'link',
      Component: () => null,
    })
  )
  const tokens = contribute(
    workspaceAreasFacet,
    (): AreaContribution => ({
      id: 'api.tokens',
      scope: 'global',
      label: 'API tokens',
      icon: 'lockClosed',
      Component: () => null,
    })
  )
  for (const available of [true, false, true]) {
    await act(async () => {
      await registry.replace(areas, available ? [integrations] : [])
    })
    expect(screen.queryAllByRole('button')).toHaveLength(available ? 3 : 0)
    expect(
      registry
        .get(commandsFacet)
        .filter((command) => command.groupId === 'interface')
    ).toHaveLength(available ? 3 : 0)
    expect(
      screen.queryByRole('button', { name: 'Create an API Token' })
    ).toBeNull()
    await act(async () => {
      await registry.replace(areas, [tokens, integrations])
    })
    expect(
      screen.getByRole('button', { name: 'Interface Workspace' })
    ).toBeVisible()
    expect(
      screen.getByRole('button', { name: 'Create an API Token' })
    ).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: 'All tools' }))
    expect(
      await screen.findByRole('menuitem', { name: 'Manage API Tokens' })
    ).toBeVisible()
    expect(
      screen.getByRole('menuitem', { name: 'AI Assistant (MCP)' })
    ).toBeVisible()
  }
})

vi.mock('@src/lib/home/Libraries', () => ({ default: () => <p>Projects</p> }))
vi.mock('@src/lib/home/Welcome', () => ({ default: () => <p>Welcome</p> }))

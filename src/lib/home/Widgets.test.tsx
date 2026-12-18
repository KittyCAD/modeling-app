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
import userEvent from '@testing-library/user-event'
import { contribute, provide, Registry, slot } from 'plankton'
import toast from 'react-hot-toast'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { homeComposerArea } from '@src/lib/zookeeper/registry/area'
import home from '@src/lib/home/registry'
import analysis from '@src/lib/analysis/registry'
import manufacture from '@src/lib/manufacturing/registry'
import {
  factoryJobsFacet,
  personalPluginsFacet,
} from '@src/lib/home/registry/contract'
import type { WorkspaceCandidate } from '@src/lib/workspaces/matching'
import { area } from '@src/lib/workspaces/presets'
import workspaces from '@src/lib/workspaces/registry'
import {
  type AreaContribution,
  workspaceAreasFacet,
  workspaceDefinitionsFacet,
  workspaceTabsService,
} from '@src/lib/workspaces/registry/contract'
import { HomeWorkspace } from '@src/lib/home/HomeWorkspace'
import {
  homeProjectEntriesFacet,
  type HomeProjectEntryContribution,
} from '@src/registry/contracts/homeProjects'
import { routerService } from '@src/registry/contracts/router'
import homeProjects from '@src/registry/extensions/homeProjects'
import { createRouterRegistryService } from '@src/registry/extensions/router'
import { RouterServiceSync } from '@src/registry/extensions/router/RouterServiceSync'

let registry: Registry
const send = vi.fn()
vi.mock('@src/lib/boot', () => ({
  useApp: () => ({ registry, commands: { send }, fileOperations: {} }),
}))
vi.mock('@src/lib/zookeeper/components/HomeComposer', () => ({
  HomeComposer: () => <textarea aria-label="Ask Zookeeper" />,
}))
vi.mock('@src/lib/wasm_lib_wrapper', () => ({}))

beforeEach(() => {
  localStorage.removeItem('zds.workspace.design')
  localStorage.removeItem('zds.workspace.homebase')
  registry = new Registry()
})
afterEach(async () => {
  cleanup()
  await registry.dispose()
})

function Home() {
  useSignals()
  const controller = useMemo(() => homeWorkspaceFor(registry), [])
  return (
    <HomeWorkspace controller={controller} header={null} welcome="Welcome">
      Projects
    </HomeWorkspace>
  )
}

function destination(id: string) {
  return contribute(
    workspaceDefinitionsFacet,
    (): WorkspaceCandidate => ({
      workspace: {
        id,
        label: id,
        defaultScope: 'global',
        defaultVersion: 1,
        layout: area('home.welcome', 'global'),
      },
    })
  )
}

const factoryPanels = ['manufacturing', 'factory.jobs'].map((id) =>
  contribute(
    workspaceAreasFacet,
    (): AreaContribution => ({
      id,
      scope: 'global',
      label: id,
      icon: 'factory',
      Component: () => null,
    })
  )
)

async function setup() {
  const routes = createRouterRegistryService()
  const providers = slot([])
  await registry.configure([
    workspaces,
    home,
    homeProjects,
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
    { initialEntries: ['/home?workspace=homebase'] }
  )
  render(<RouterProvider router={router} />)
  await screen.findByRole('button', { name: 'New Design' })
  return { router, providers }
}

const click = (name: string | RegExp) =>
  fireEvent.click(screen.getByRole('button', { name }))

it('uses the live composer above the widgets without registering a second one', async () => {
  const { router } = await setup()
  const composer = screen.getByRole('region', { name: 'Zookeeper' })
  expect(
    await within(composer).findByRole('textbox', { name: 'Ask Zookeeper' })
  ).toBeEnabled()
  expect(screen.queryByRole('region', { name: 'Libraries' })).toBeNull()

  await act(() => router.navigate('/home?workspace=design'))
  expect(screen.getByRole('region', { name: 'Libraries' })).toBeVisible()
  expect(
    await screen.findByRole('textbox', { name: 'Ask Zookeeper' })
  ).toBeEnabled()
  expect(await screen.findByText('Start a design')).toBeVisible()
})

it('switches between Homebase previews and keeps sample chats local', async () => {
  const user = userEvent.setup()
  const { router } = await setup()
  const choose = async (from: string, to: string) => {
    const area = within(screen.getByRole('region', { name: from }))
    await user.click(area.getByRole('button', { name: 'Show area types' }))
    await user.click(screen.getByRole('option', { name: to }))
  }
  await choose('Zookeeper', 'Zookeeper Chat')
  const history = within(
    await screen.findByRole('complementary', { name: 'Recent Chats' })
  )
  expect(history.getAllByRole('button')).toHaveLength(6)
  expect(screen.getByRole('heading', { name: 'Bracket' })).toBeVisible()
  expect(screen.getByPlaceholderText('Ask about this model...')).toBeDisabled()
  await user.click(history.getByRole('button', { name: /Hinge/ }))
  expect(screen.getByRole('heading', { name: 'Hinge' })).toBeVisible()
  expect(screen.getByText(/Each leaf has two/)).toBeVisible()
  expect(screen.getByText('Viewer')).toBeVisible()
  click('Toggle viewer')
  expect(screen.queryByText('Viewer')).toBeNull()
  click('Toggle recent chats')
  expect(
    screen.queryByRole('complementary', { name: 'Recent Chats' })
  ).toBeNull()
  await choose('Zookeeper Chat', 'Zookeeper')
  expect(
    await screen.findByRole('textbox', { name: 'Ask Zookeeper' })
  ).toBeVisible()
  expect(screen.getByRole('button', { name: 'New Design' })).toBeVisible()
  expect(router.state.location.search).toBe('?workspace=homebase')
})

it('places all four widgets under a single Welcome Area header', async () => {
  const { providers } = await setup()
  await act(() => registry.replace(providers, [manufacture, analysis]))
  const welcome = within(screen.getByRole('region', { name: 'Welcome Area' }))
  expect(welcome.getAllByRole('combobox', { name: 'Area type' })).toHaveLength(
    1
  )
  expect(welcome.getAllByRole('group')).toHaveLength(4)
  for (const name of ['Design', 'Manufacture', 'Extend', 'Interface']) {
    const widget = within(welcome.getByRole('group', { name }))
    expect(
      widget.getByRole('button', { name: `Open ${name} workspace` })
    ).toBeVisible()
  }
  const user = userEvent.setup()
  await user.click(welcome.getByRole('button', { name: 'Show area types' }))
  expect(screen.getByRole('option', { name: 'Welcome Area' })).toBeVisible()
  // The Manufacture shortcut can be placed independently of the Welcome widgets.
  expect(screen.getByRole('option', { name: 'Manufacture' })).toBeVisible()
  expect(
    screen.queryByRole('option', {
      name: /^(Design|Extend|Interface)$/,
    })
  ).toBeNull()
  await user.keyboard('{Escape}')
  click('Collapse Welcome Area')
  expect(screen.queryByRole('button', { name: 'New Design' })).toBeNull()
  expect(screen.getByRole('region', { name: 'Zookeeper' })).toBeVisible()
  click('Expand Welcome Area')
  expect(
    await screen.findByRole('button', { name: 'New Design' })
  ).toBeVisible()
})

it('withdraws and restores the Homebase choices and Design starters with their plugins', async () => {
  const { router, providers } = await setup()
  const user = userEvent.setup()
  async function checkChoices(hasAnalysis: boolean, hasManufacture: boolean) {
    const welcome = within(screen.getByRole('region', { name: 'Welcome Area' }))
    expect(!!welcome.queryByRole('group', { name: 'Manufacture' })).toBe(
      hasManufacture
    )
    await user.click(welcome.getByRole('button', { name: 'Show area types' }))
    expect(!!screen.queryByRole('option', { name: 'Analysis' })).toBe(
      hasAnalysis
    )
    expect(!!screen.queryByRole('option', { name: 'Manufacture' })).toBe(
      hasManufacture
    )
    await user.keyboard('{Escape}')
  }
  await checkChoices(false, false)
  await act(() => registry.replace(providers, [analysis]))
  await checkChoices(true, false)
  await act(() => registry.replace(providers, [manufacture]))
  await checkChoices(false, true)
  await act(() => registry.replace(providers, [analysis, manufacture]))
  await checkChoices(true, true)
  await act(() => router.navigate('/home?workspace=design'))
  click('Expand Analysis')
  click('Expand Manufacture')
  await screen.findByText('What do you want to test?')
  await act(() => registry.replace(providers, []))
  expect(screen.queryByRole('region', { name: 'Analysis' })).toBeNull()
  expect(screen.queryByRole('region', { name: 'Manufacture' })).toBeNull()
  expect(screen.queryByText(/is unavailable/)).toBeNull()
  await act(() => registry.replace(providers, [analysis, manufacture]))
  expect(await screen.findByText('What do you want to test?')).toBeVisible()
  expect(screen.getByRole('region', { name: 'Manufacture' })).toBeVisible()
})

it('offers a starting action in all four widgets and keeps Homebase open in its own Tab', async () => {
  const { router, providers } = await setup()
  expect(screen.getByText('No recent projects.')).toBeVisible()
  click('New Design')
  expect(send).toHaveBeenCalledWith({
    type: 'Find and select command',
    data: { groupId: 'projects', name: 'Create project' },
  })
  await act(() =>
    registry.replace(providers, [
      ...factoryPanels,
      destination('manufacture'),
      destination('extend'),
    ])
  )
  expect(screen.getByText('No recent jobs.')).toBeVisible()
  for (const [name, search] of [
    ['All Projects', '?workspace=design'],
    ['Recent Jobs', '?workspace=manufacture&action=recent-jobs'],
    ['Submit Factory Job', '?workspace=manufacture&action=new-job'],
    ['Create a Plugin', '?workspace=extend&action=new-plugin'],
    ['Explore APIs', '?workspace=api'],
    ['Get API Token', '?workspace=api&action=new-token'],
    ['AI Assistant (MCP)', '?workspace=api&guide=mcp'],
    ['Terminal (CLI)', '?workspace=api&guide=cli'],
    ['Editor Setup (LSP)', '?workspace=api&guide=lsp'],
  ]) {
    click(name)
    expect(router.state.location.search).toBe(search)
    expect(registry.required(workspaceTabsService).items.value[0].href).toBe(
      '/home?workspace=homebase'
    )
    await act(() => router.navigate(-1))
  }
  await act(() => registry.replace(providers, [destination('interface')]))
  click('Open Design workspace')
  expect(router.state.location.search).toBe('?workspace=design')
  await act(() => router.navigate(-1))
  click('Open Interface workspace')
  expect(router.state.location.search).toBe('?workspace=interface')
  await act(() => router.navigate(-1))
})

it('links the most recently modified accessible projects to their own project route', async () => {
  const { providers } = await setup()
  const entries: HomeProjectEntryContribution[] = [
    {
      source: 'remote',
      status: 'cloud-only',
      readWriteAccess: true,
      remoteProjectId: 'older',
      name: 'Block',
      modified: 1,
    },
    {
      source: 'remote',
      status: 'cloud-only',
      readWriteAccess: true,
      remoteProjectId: 'one/two',
      name: 'bracket',
      title: 'Bracket',
      modified: 2,
    },
    {
      source: 'local',
      status: 'local',
      readWriteAccess: false,
      localProjectPath: '/private',
      name: 'Private',
      modified: 3,
    },
  ]
  await act(() =>
    registry.replace(providers, [
      contribute(homeProjectEntriesFacet, () => entries),
    ])
  )
  const links = within(
    screen.getByRole('group', { name: 'Design' })
  ).getAllByRole('link')
  expect(links.map((item) => item.textContent)).toEqual(['Bracket', 'Block'])
  expect(links[0]).toHaveAttribute('href', '/project/one%2Ftwo')
})

it('opens the same Factory job from Design without starting a new quote', async () => {
  const { router, providers } = await setup()
  await act(() =>
    registry.replace(providers, [
      factoryPanels[0],
      manufacture,
      contribute(factoryJobsFacet, () => [
        { id: 'part & 1', title: 'Mount', status: 'Awaiting quote' },
      ]),
    ])
  )
  await act(() => router.navigate('/home?workspace=design'))
  click('Expand Manufacture')
  const pane = within(
    await screen.findByRole('region', { name: 'Manufacture' })
  )
  const job = await pane.findByRole('button', { name: /Mount.*Awaiting quote/ })
  expect(
    pane.queryByRole('button', { name: 'Open Manufacture workspace' })
  ).toBeNull()
  expect(pane.getByRole('button', { name: 'Recent Jobs' })).toBeVisible()
  expect(pane.getByRole('button', { name: 'Submit Factory Job' })).toBeVisible()
  fireEvent.click(job)
  expect(router.state.location.search).toBe(
    '?workspace=manufacture&job=part+%26+1'
  )
})

it('hands off the selected job or plugin and handles destinations appearing and disappearing', async () => {
  const { router, providers } = await setup()
  const unavailable = vi.spyOn(toast, 'error').mockReturnValue('unavailable')
  expect(
    screen.queryByRole('button', { name: 'Open Manufacture workspace' })
  ).toBeNull()
  expect(router.state.location.search).toBe('?workspace=homebase')
  const items = [
    ...factoryPanels,
    destination('manufacture'),
    destination('extend'),
    contribute(factoryJobsFacet, () => [
      { id: 'part & 1', title: 'Mount', status: 'Awaiting quote' },
    ]),
    contribute(personalPluginsFacet, () => [
      { id: 'holes/2', title: 'Hole Pattern Builder' },
    ]),
  ]
  await act(() => registry.replace(providers, items))
  click(/Mount.*Awaiting quote/)
  expect(router.state.location.search).toBe(
    '?workspace=manufacture&job=part+%26+1'
  )
  await act(() => router.navigate(-1))
  click(/Hole Pattern Builder/)
  expect(router.state.location.search).toBe(
    '?workspace=extend&plugin=holes%2F2'
  )
  await act(() => router.navigate(-1))
  await act(() => registry.replace(providers, []))
  expect(screen.queryByText('Mount')).toBeNull()
  click('Open Extend workspace')
  expect(unavailable).toHaveBeenCalledOnce()
  await act(() => registry.replace(providers, items))
  click('Open Extend workspace')
  expect(router.state.location.search).toBe('?workspace=extend')
})

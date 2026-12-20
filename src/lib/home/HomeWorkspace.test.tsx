import viewer from '@src/lib/viewer/registry'
import projectAreas from '@src/lib/homeProjects/registry'
import { useMemo } from 'react'
import { homeWorkspaceFor } from '@src/lib/home/registry/workspace'
import { useSignals } from '@preact/signals-react/runtime'
import { signal } from '@preact/signals-core'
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
import { area } from '@src/lib/workspaces/presets'
import { createArrangement } from '@src/lib/workspaces/layout'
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
  useApp: () => ({ registry, commands: { send }, fileOperations: {} }),
}))
vi.mock('@src/lib/home/Libraries', () => ({
  default: () => <p>Project browser</p>,
}))
vi.mock('@src/lib/home/Welcome', () => ({ default: () => <p>Welcome</p> }))
vi.mock('@src/lib/homeProjects/Projects', () => ({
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
    { initialEntries: ['/home?workspace=homebase'] }
  )
  render(<RouterProvider router={router} />)
  await screen.findByRole('textbox', { name: 'Ask Zookeeper' })
  return { router, providers }
}

it('falls back to Home for an old Homebase link and keeps the composer available in Design', async () => {
  const { router } = await setup()
  const tabs = registry.required(workspaceTabsService)
  expect(tabs.selection.peek()?.workspace.id).toBe('home.dashboard')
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
  expect(
    await screen.findByText('Select a supported 3D file to preview it.')
  ).toBeVisible()
})

it('reclaims empty chat space on Home and respects manual collapse when chats arrive', async () => {
  const empty = signal(true)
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
          empty,
          Component: () => <div>History</div>,
        })
      ),
    ])
  })
  const prompt = screen.getByRole('textbox', { name: 'Ask Zookeeper' })
  expect(screen.queryByRole('region', { name: 'Recent Chats' })).toBeNull()
  expect(
    screen.queryByRole('button', { name: 'Expand Recent Chats' })
  ).toBeNull()
  act(() => {
    empty.value = false
  })
  expect(await screen.findByText('History')).toBeVisible()
  expect(screen.getByRole('textbox', { name: 'Ask Zookeeper' })).toBe(prompt)
  fireEvent.click(screen.getByRole('button', { name: 'Collapse Recent Chats' }))
  act(() => {
    empty.value = true
  })
  act(() => {
    empty.value = false
  })
  expect(
    screen.getByRole('button', { name: 'Expand Recent Chats' })
  ).toBeVisible()
})

it('preserves existing live Areas when restoring a layout with retired panes', () => {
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
      sizes: [5, 35, 5, 5, 5, 5, 45],
      children: [
        area('home.chat', 'global'),
        composer,
        area('home.widgets', 'global'),
        area('home.manufacture', 'global'),
        area('factory.history', 'global'),
        area('zookeeper.projectDrawer', 'global'),
        jobs,
      ],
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

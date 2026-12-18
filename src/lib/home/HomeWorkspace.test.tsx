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
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { homeComposerArea } from '@src/lib/zookeeper/registry/area'
import home from '@src/lib/home/registry'
import analysis from '@src/lib/analysis/registry'
import manufacture from '@src/lib/manufacturing/registry'
import { area } from '@src/lib/workspaces/presets'
import { createArrangement } from '@src/lib/workspaces/layout'
import workspaces from '@src/lib/workspaces/registry'
import {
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
  return (
    <HomeWorkspace controller={controller} header={null} welcome="Welcome">
      Projects
    </HomeWorkspace>
  )
}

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
  await screen.findByRole('textbox', { name: 'Ask Zookeeper' })
  return { router, providers }
}

const click = (name: string | RegExp) =>
  fireEvent.click(screen.getByRole('button', { name }))

it('falls back to Home for an old Homebase link and keeps the composer available in Design', async () => {
  const { router } = await setup()
  expect(
    registry.required(workspaceTabsService).library.active.peek()?.definition.id
  ).toBe('home.dashboard')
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

it('keeps Welcome available and excludes the retired Areas when their plugins load', async () => {
  const { router, providers } = await setup()
  const user = userEvent.setup()
  await act(() => registry.replace(providers, [analysis, manufacture]))
  const composer = within(screen.getByRole('region', { name: 'Zookeeper' }))
  await user.click(composer.getByRole('button', { name: 'Show area types' }))
  expect(screen.getByRole('option', { name: 'Welcome' })).toBeVisible()
  expect(
    screen.getByRole('option', { name: 'New Manufacturing Job' })
  ).toBeVisible()
  for (const name of [
    'Welcome Area',
    'Zookeeper Chat',
    'Manufacture',
    'Recent Jobs',
  ]) {
    expect(screen.queryByRole('option', { name })).toBeNull()
  }
  await user.keyboard('{Escape}')
  await act(() => router.navigate('/home?workspace=design'))
  click('Expand Analysis')
  expect(
    screen.queryByRole('button', { name: 'Expand Manufacture' })
  ).toBeNull()
  await screen.findByText('What do you want to test?')
  await act(() => registry.replace(providers, []))
  expect(screen.queryByRole('region', { name: 'Analysis' })).toBeNull()
  expect(screen.queryByText(/is unavailable/)).toBeNull()
  await act(() => registry.replace(providers, [analysis, manufacture]))
  expect(await screen.findByText('What do you want to test?')).toBeVisible()
})

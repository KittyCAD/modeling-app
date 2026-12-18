import '@src/lib/projectSession/next/testFeature'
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
import { factoryJobsFacet } from '@src/lib/home/registry/contract'
import workspaces from '@src/lib/workspaces/registry'
import { workspaceAreasFacet } from '@src/lib/workspaces/registry/contract'
import { HomeWorkspace } from '@src/lib/workspaces/WorkspaceHost'
import { routerService } from '@src/registry/contracts/router'
import { createRouterRegistryService } from '@src/registry/extensions/router'
import { RouterServiceSync } from '@src/registry/extensions/router/RouterServiceSync'

let registry: Registry
vi.mock('@src/lib/boot', () => ({
  useApp: () => ({ registry }),
}))
vi.mock('@src/lib/zookeeper/components/HomeComposer', () => ({
  HomeComposer: () => <textarea aria-label="Ask Zookeeper" />,
}))
vi.mock('@src/lib/wasm_lib_wrapper', () => ({}))

beforeEach(() => {
  localStorage.removeItem('zds.workspace.design')
  registry = new Registry()
})
afterEach(async () => {
  cleanup()
  await registry.dispose()
})

function Home() {
  useSignals()
  const router = registry.required(routerService)
  return (
    <HomeWorkspace
      registry={registry}
      location={router.location.value}
      header={null}
      welcome="Welcome"
    >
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
    { initialEntries: ['/home?workspace=design'] }
  )
  render(<RouterProvider router={router} />)
  await screen.findByRole('textbox', { name: 'Ask Zookeeper' })
  return { router, providers }
}

const click = (name: string | RegExp) =>
  fireEvent.click(screen.getByRole('button', { name }))

it('keeps the Welcome sidebar and live composer in Design', async () => {
  await setup()
  expect(screen.getByRole('region', { name: 'Welcome' })).toHaveTextContent(
    'Welcome'
  )
  expect(screen.getByRole('region', { name: 'Libraries' })).toBeVisible()
  expect(
    await screen.findByRole('textbox', { name: 'Ask Zookeeper' })
  ).toBeEnabled()
  expect(await screen.findByText('Start a design')).toBeVisible()
})

it('switches between the live composer and local sample chats in Design', async () => {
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
  expect(router.state.location.search).toBe('?workspace=design')
})

it('withdraws and restores the Design starters with their plugins', async () => {
  const { providers } = await setup()
  const user = userEvent.setup()
  async function checkChoices(hasAnalysis: boolean, hasManufacture: boolean) {
    const welcome = within(screen.getByRole('region', { name: 'Welcome' }))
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

it('opens the same Factory job from Design without starting a new quote', async () => {
  const { router, providers } = await setup()
  await act(() =>
    registry.replace(providers, [
      manufacture,
      contribute(factoryJobsFacet, () => [
        { id: 'part & 1', title: 'Mount', status: 'Awaiting quote' },
      ]),
    ])
  )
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

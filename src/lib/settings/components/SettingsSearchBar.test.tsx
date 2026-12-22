import { SettingsNavigation } from '@src/lib/settings/SettingsNavigation'
import { signal } from '@preact/signals-core'
import { PluginsList } from '@src/lib/settings/components/PluginList'
import { SettingsSearchBar } from '@src/lib/settings/components/SettingsSearchBar'
import { createProjectRouteRevalidation } from '@src/lib/projectRouteRevalidation'
import { createSettings } from '@src/lib/settings/initialSettings'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Registry } from 'plankton'
import { createZdsPlugin } from '@src/registry/createZdsPlugin'
import { settingsFacet } from '@src/registry/contracts/settings'
import { createMemoryRouter, Outlet, RouterProvider } from 'react-router-dom'
import { afterEach, expect, it, vi } from 'vitest'

let registry: Registry
let router: ReturnType<typeof createMemoryRouter> | undefined
let settings = createSettings()
const send = vi.fn()
const account = signal<{ id: string } | undefined>(undefined)
vi.mock('@src/lib/boot', () => ({
  useApp: () => ({
    registry,
    failedPluginLoads: signal(new Set<string>()),
    auth: {
      useAuthState: () => ({
        matches: (state: string) => state === 'loggedIn',
        context: { user: account.value },
      }),
    },
    settings: { actor: { send }, useSettings: () => settings },
    userFeatures: { useContext: () => ({ featureIds: new Set() }) },
  }),
}))

afterEach(async () => {
  cleanup()
  settings = createSettings()
  send.mockClear()
  account.value = undefined
  router?.dispose()
  router = undefined
  await registry?.dispose()
})

it.each([
  ['/local/:id', '/local/legacy'],
  ['/local/:path', '/local/%2Fprojects%2Fpart'],
  ['/project/:id', '/project/cloud-id'],
])(
  'keeps project options and editor state when searching settings under %s',
  async (route, base) => {
    registry = new Registry()
    const load = vi.fn(() => null)
    router = createMemoryRouter(
      [
        {
          path: route,
          loader: load,
          shouldRevalidate: createProjectRouteRevalidation(
            route,
            ['/settings', '/telemetry'],
            route.includes(':path') ? 'path' : 'id'
          ),
          element: (
            <>
              <input aria-label="Editor draft" defaultValue="saved code" />
              <Outlet />
            </>
          ),
          children: [
            {
              path: 'settings',
              element: (
                <SettingsNavigation>
                  <SettingsSearchBar hasOpenProject />
                </SettingsNavigation>
              ),
            },
          ],
        },
      ],
      {
        initialEntries: [
          `${base}/settings?pool=existing&tag=one&tag=two&tab=user`,
        ],
      }
    )
    render(<RouterProvider router={router} />)
    const draft = await screen.findByRole('textbox', { name: 'Editor draft' })
    fireEvent.change(draft, { target: { value: 'unsaved code' } })
    const user = userEvent.setup()
    await user.type(screen.getByRole('combobox'), 'Default Unit')
    await user.click(
      await screen.findByRole('option', { name: /project.*default unit/i })
    )
    const query = new URLSearchParams(router.state.location.search)
    expect(query.get('pool')).toBe('existing')
    expect(query.getAll('tag')).toEqual(['one', 'two'])
    expect(query.get('tab')).toBe('project')
    expect(router.state.location.hash).toBe('#defaultUnit')
    expect(screen.getByRole('textbox', { name: 'Editor draft' })).toBe(draft)
    expect(draft).toHaveValue('unsaved code')
    await user.clear(screen.getByRole('combobox'))
    await user.type(screen.getByRole('combobox'), 'Default Unit')
    await user.click(
      await screen.findByRole('option', { name: /project.*default unit/i })
    )
    expect(load).toHaveBeenCalledTimes(1)
    await act(() => router!.revalidate())
    expect(load).toHaveBeenCalledTimes(2)
  }
)

it('links a registered plugin search result to its actual toggle row', async () => {
  registry = new Registry()
  await registry.configure([
    ...createZdsPlugin({
      id: 'first',
      title: 'First plugin',
      description: 'Another extension',
      items: [],
    }),
    ...createZdsPlugin({
      id: 'sample-plugin',
      title: 'Sample plugin',
      description: 'Test extension',
      items: [],
      defaultSetting: 'off',
      activationSetting: { category: 'plugins', settingName: 'customKey' },
    }),
    ...createZdsPlugin({
      id: 'hidden',
      title: 'Hidden plugin',
      description: 'Unavailable extension',
      items: [],
      activationSetting: {
        category: 'plugins',
        settingName: 'hidden',
        hideOnPlatform: 'both',
      },
    }),
  ])
  settings = createSettings(registry.get(settingsFacet))
  router = createMemoryRouter([
    {
      path: '*',
      element: (
        <>
          <SettingsNavigation>
            <SettingsSearchBar hasOpenProject />
          </SettingsNavigation>
          <PluginsList />
        </>
      ),
    },
  ])
  render(<RouterProvider router={router} />)
  const user = userEvent.setup()
  const search = screen.getByRole('combobox')
  await user.type(search, 'Named Views')
  expect(
    screen.queryByRole('option', { name: /project.*named views/i })
  ).toBeNull()
  await user.clear(search)
  expect(screen.getAllByRole('checkbox')).toHaveLength(2)
  expect(screen.getByRole('checkbox', { name: 'First plugin' })).toBeChecked()
  await user.type(search, 'plugin')
  await screen.findByRole('option', { name: /plugins.*first plugin/i })
  expect(screen.queryByRole('option', { name: /hidden plugin/i })).toBeNull()
  await user.click(
    await screen.findByRole('option', { name: /plugins.*sample plugin/i })
  )
  expect(router.state.location.search).toBe('?tab=plugins')
  const checkbox = screen.getByRole('checkbox', { name: 'Sample plugin' })
  expect(
    document.getElementById(router.state.location.hash.slice(1))
  ).toContainElement(checkbox)
  expect(checkbox).not.toBeChecked()
  checkbox.focus()
  await user.keyboard(' ')
  expect(send).toHaveBeenCalledExactlyOnceWith({
    type: 'set.plugins.customKey',
    data: { level: 'user', value: true },
  })
})

it.each([
  ['System prompt', 'zookeeperInstructions'],
  ['Allow proactive Workspace changes', 'zookeeperWorkspaces'],
])('only offers %s when the editor has an account', async (title, id) => {
  registry = new Registry()
  router = createMemoryRouter([
    {
      path: '*',
      element: (
        <SettingsNavigation>
          <SettingsSearchBar hasOpenProject />
        </SettingsNavigation>
      ),
    },
  ])
  render(<RouterProvider router={router} />)
  const user = userEvent.setup()
  await user.type(screen.getByRole('combobox'), title)
  const result = () =>
    screen.queryByRole('option', { name: new RegExp(title, 'i') })
  expect(result()).toBeNull()
  act(() => {
    account.value = { id: 'test' }
  })
  expect(result()).toBeVisible()
  act(() => {
    account.value = undefined
  })
  expect(result()).toBeNull()
  act(() => {
    account.value = { id: 'test' }
  })
  await user.click(screen.getByRole('option', { name: new RegExp(title, 'i') }))
  expect(router.state.location.search).toBe('?tab=user')
  expect(router.state.location.hash).toBe('#' + id)
})

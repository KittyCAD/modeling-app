import { PluginsList } from '@src/lib/settings/components/PluginList'
import { SettingsSearchBar } from '@src/lib/settings/components/SettingsSearchBar'
import { createProjectRouteRevalidation } from '@src/lib/projectRouteRevalidation'
import { createSettings } from '@src/lib/settings/initialSettings'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createPlugin, Registry } from 'plankton'
import { createMemoryRouter, Outlet, RouterProvider } from 'react-router-dom'
import { afterEach, expect, it, vi } from 'vitest'

let registry: Registry
let router: ReturnType<typeof createMemoryRouter> | undefined
const settings = createSettings()
vi.mock('@src/lib/boot', () => ({
  useApp: () => ({
    registry,
    settings: { useSettings: () => settings },
    userFeatures: { useContext: () => ({ featureIds: new Set() }) },
  }),
}))

afterEach(async () => {
  cleanup()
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
            { path: 'settings', element: <SettingsSearchBar hasOpenProject /> },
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
    createPlugin({
      id: 'sample-plugin',
      title: 'Sample plugin',
      description: 'Test extension',
      items: [],
    }),
  ])
  router = createMemoryRouter([
    {
      path: '*',
      element: (
        <>
          <SettingsSearchBar hasOpenProject />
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
  await user.type(search, 'Sample plugin')
  await user.click(
    await screen.findByRole('option', { name: /plugins.*sample plugin/i })
  )
  expect(router.state.location.search).toBe('?tab=plugins')
  expect(
    document.getElementById(router.state.location.hash.slice(1))
  ).toContainElement(screen.getByRole('checkbox'))
})

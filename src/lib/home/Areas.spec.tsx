import { routerService } from '@src/registry/contracts/router'
import { App } from '@src/lib/app'
import { AppContext } from '@src/lib/boot'
import { workspaceAreasFacet } from '@src/lib/workspaces/registry/contract'
import { createTestWasmRegistryItem } from '@src/unitTestUtils'
import { fireEvent, render, screen } from '@testing-library/react'
import { Suspense } from 'react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { expect, it, vi } from 'vitest'

vi.mock('@src/components/Announcements', () => ({ Announcements: () => null }))

it('renders Welcome and Libraries without Home and keeps sorting inside the project', async () => {
  const app = App.fromProvided({
    registryOverrides: [createTestWasmRegistryItem()],
  })
  await app.registryReady
  const areas = app.registry.observe(workspaceAreasFacet).value
  const router = createMemoryRouter(
    [
      {
        path: '*',
        element: (
          <AppContext.Provider value={app}>
            <Suspense>
              {areas.map(
                (area) =>
                  area.scope === 'global' &&
                  ['home.welcome', 'home.libraries'].includes(area.id) && (
                    <area.Component key={area.id} />
                  )
              )}
            </Suspense>
          </AppContext.Provider>
        ),
      },
    ],
    { initialEntries: ['/project?workspace=design'] }
  )
  const disconnect = app.registry.required(routerService).seed({
    location: router.state.location,
    navigate: router.navigate.bind(router),
  })
  const view = render(<RouterProvider router={router} />)
  try {
    expect(await screen.findByTestId('home-new-file')).toBeVisible()
    expect(
      screen.queryByRole('button', { name: /Try the new layout/ })
    ).toBeNull()
    fireEvent.change(await screen.findByRole('combobox', { name: 'Sort by' }), {
      target: { value: 'name' },
    })
    expect(router.state.location.pathname).toBe('/project')
    expect(router.state.location.search).toBe('?workspace=design')
  } finally {
    view.unmount()
    disconnect()
    router.dispose()
    await app.dispose()
  }
})

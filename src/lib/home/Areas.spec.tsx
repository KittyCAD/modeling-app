import { testNavigation, TestView } from '@src/test-setup/navigation'
import { routerService } from '@src/lib/navigation/registry/contract'
import { App } from '@src/lib/app'
import { AppContext } from '@src/lib/boot'
import { workspaceAreasFacet } from '@src/lib/workspaces/registry/contract'
import { createTestWasmRegistryItem } from '@src/unitTestUtils'
import { fireEvent, render, screen } from '@testing-library/react'
import { Suspense } from 'react'
import { expect, it, vi } from 'vitest'

vi.mock('@src/components/Announcements', () => ({ Announcements: () => null }))

it('renders Welcome and Libraries without Home and keeps sorting inside the project', async () => {
  const app = App.fromProvided({
    registryOverrides: [createTestWasmRegistryItem()],
  })
  await app.registryReady
  const areas = app.registry.observe(workspaceAreasFacet).value
  const router = testNavigation(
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
  app.registry.required(routerService).commit(router.entry)
  const disconnect = app.registry
    .required(routerService)
    .connect(router.navigate)
  const view = render(<TestView router={router} />)
  try {
    expect(await screen.findByTestId('home-new-file')).toBeVisible()
    fireEvent.change(await screen.findByRole('combobox', { name: 'Sort by' }), {
      target: { value: 'name' },
    })
    expect(router.entry.pathname).toBe('/project')
    expect(router.entry.search).toBe('?workspace=design')
  } finally {
    view.unmount()
    disconnect()
    router.dispose()
    await app.dispose()
  }
})

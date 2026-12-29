import { projectCatalogEntriesFacet } from '@src/lib/projectLibraries/registry/catalog'
import { projectLibraryTypesFacet } from '@src/lib/projectLibraries/registry/contract'
import {
  testNavigation,
  TestNavigation,
  TestView,
} from '@src/test-setup/navigation'
import { routerService } from '@src/lib/navigation/registry/contract'
import { App } from '@src/lib/app'
import { AppContext } from '@src/lib/boot'
import Libraries from '@src/lib/home/Libraries'
import { workspaceAreasFacet } from '@src/lib/workspaces/registry/contract'
import { createTestWasmRegistryItem } from '@src/unitTestUtils'
import { fireEvent, render, screen } from '@testing-library/react'
import { contribute } from 'plankton'
import { Suspense } from 'react'
import { expect, it, vi } from 'vitest'

vi.mock('@src/components/Announcements', () => ({ Announcements: () => null }))

it('opens in tile view and keeps the same cards and search when switching views', async () => {
  const library = { id: 'shop', type: 'shop', path: '/shop', title: 'Shop' }
  const app = App.fromProvided({
    registryOverrides: [
      createTestWasmRegistryItem(),
      contribute(projectLibraryTypesFacet, () => ({
        type: library.type,
        title: library.title,
        homeSection: { title: 'Test libraries' },
        libraries: [library],
      })),
      contribute(projectCatalogEntriesFacet, () => ({
        libraryId: library.id,
        name: 'Bracket',
        source: 'remote' as const,
        status: 'cloud-only' as const,
        readWriteAccess: false,
        kclFileCount: 2,
      })),
    ],
  })
  await app.registryReady
  const view = render(
    <TestNavigation>
      <AppContext.Provider value={app}>
        <Libraries />
        <Libraries />
      </AppContext.Provider>
    </TestNavigation>
  )
  try {
    const [list] = screen.getAllByRole('button', { name: 'List view' })
    const [tiles, otherTiles] = screen.getAllByRole('button', {
      name: 'Tile view',
      pressed: true,
    })
    const search = screen.getAllByPlaceholderText(/Search projects/)[0]
    const [refresh] = screen.getAllByRole('button', {
      name: 'Refresh projects',
    })
    const [create] = screen.getAllByRole('button', { name: 'Create project' })
    expect(search).toAppearBefore(refresh)
    expect(refresh).toAppearBefore(list)
    expect(tiles).toAppearBefore(create)
    fireEvent.change(search, { target: { value: 'Bracket' } })
    const [card, other] = screen.getAllByRole('link', { name: /Bracket/ })
    const preview = card.closest('[data-project-view]')
    expect(preview).toHaveAttribute('data-project-view', 'tiles')
    expect(card).toHaveTextContent('View-only')
    expect(card).toHaveTextContent('2 files')
    fireEvent.click(list)
    expect(list).toHaveAttribute('aria-pressed', 'true')
    expect(tiles).toHaveAttribute('aria-pressed', 'false')
    expect(search).toHaveValue('Bracket')
    expect(card).toBeInTheDocument()
    expect(preview).toHaveAttribute('data-project-view', 'list')
    expect(other.closest('[data-project-view]')).toHaveAttribute(
      'data-project-view',
      'tiles'
    )
    expect(otherTiles).toHaveAttribute('aria-pressed', 'true')

    if (preview) preview.scrollTop = 200
    fireEvent.click(
      screen.getAllByRole('link', { name: 'Open Shop library' })[0]
    )
    expect(screen.getByRole('link', { name: 'All libraries' })).toBeVisible()
    const [project] = screen.getAllByRole('link', { name: /Bracket/ })
    const contents = project.closest('[data-project-view]')
    expect(contents).toHaveAttribute('data-project-view', 'list')
    expect(contents?.scrollTop).toBe(0)
    fireEvent.click(tiles)
    expect(contents).toHaveAttribute('data-project-view', 'tiles')
  } finally {
    view.unmount()
    await app.dispose()
  }
})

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
    expect(
      screen.queryByRole('button', { name: /Try the new layout/ })
    ).toBeNull()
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

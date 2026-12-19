import { createProjectRouteRevalidation } from '@src/lib/projectRouteRevalidation'
import { Telemetry } from '@src/routes/Telemetry'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, Outlet, RouterProvider } from 'react-router-dom'
import { afterEach, expect, it, vi } from 'vitest'

let router: ReturnType<typeof createMemoryRouter> | undefined
afterEach(() => {
  cleanup()
  router?.dispose()
  router = undefined
})

it.each(
  [
    ['/local/:id', '/local/legacy'],
    ['/local/:path', '/local/%2Fprojects%2Fpart'],
    ['/project/:id', '/project/cloud-id'],
  ].flatMap(([route, base]) =>
    ['button', 'Escape'].map((method) => ({ route, base, method }))
  )
)(
  'closes Telemetry with $method under $route without replacing the project',
  async ({ route, base, method }) => {
    const loader = vi.fn(() => null)
    router = createMemoryRouter(
      [
        {
          path: route,
          loader,
          shouldRevalidate: createProjectRouteRevalidation(
            route,
            route.startsWith('/file')
              ? '/settings'
              : ['/settings', '/telemetry'],
            route.includes(':path') ? 'path' : 'id'
          ),
          element: (
            <>
              <input aria-label="Editor draft" defaultValue="unsaved code" />
              <Outlet />
            </>
          ),
          children: [{ path: 'telemetry', element: <Telemetry /> }],
        },
      ],
      { initialEntries: [`${base}/telemetry?pool=existing`] }
    )
    render(<RouterProvider router={router} />)
    const editor = await screen.findByRole('textbox', {
      name: 'Editor draft',
      hidden: true,
    })
    expect(
      await screen.findByRole('heading', { name: 'Telemetry' })
    ).toBeVisible()
    expect(
      screen.getByRole('heading', { name: 'Startup Performance' })
    ).toBeVisible()
    const user = userEvent.setup()
    if (method === 'Escape') await user.keyboard('{Escape}')
    else await user.click(screen.getByTestId('settings-close-button'))
    await waitFor(() =>
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    )
    expect(router.state.location.pathname + router.state.location.search).toBe(
      `${base}?pool=existing`
    )
    expect(screen.getByRole('textbox', { name: 'Editor draft' })).toBe(editor)
    expect(editor).toHaveValue('unsaved code')
    expect(loader).toHaveBeenCalledTimes(1)
  }
)

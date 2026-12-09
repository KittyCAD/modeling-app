import UserSidebarMenu from '@src/lib/auth/UserSidebarMenu'
import { PATHS } from '@src/lib/paths'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { RouterProvider, createMemoryRouter } from 'react-router-dom'
import { afterEach, expect, it, vi } from 'vitest'

vi.mock('@src/lib/isDesktop', () => ({ isDesktop: vi.fn(() => false) }))
vi.mock('@src/hooks/usePlatform', () => ({ default: () => 'macos' }))

const actions = {
  onSignOut: vi.fn(),
  onSignOutAll: vi.fn(),
}
afterEach(cleanup)

it('opens account settings through the route supplied by the header', () => {
  const settingsBasePath = '/file/captured-file'
  const router = createMemoryRouter(
    [
      {
        path: '*',
        element: (
          <UserSidebarMenu {...actions} settingsBasePath={settingsBasePath} />
        ),
      },
    ],
    { initialEntries: ['/file/some-other-file'] }
  )
  render(<RouterProvider router={router} />)
  fireEvent.click(screen.getByTestId('user-sidebar-toggle'))
  fireEvent.click(screen.getByRole('button', { name: /User settings/ }))
  expect(router.state.location.pathname + router.state.location.search).toBe(
    settingsBasePath + PATHS.SETTINGS_USER
  )
  expect(screen.queryByTestId('user-dropdown')).not.toBeInTheDocument()
})

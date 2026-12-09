import { AppLogoLink } from '@src/lib/appLogo/AppLogoLink'
import { PATHS } from '@src/lib/paths'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, expect, it, vi } from 'vitest'

afterEach(cleanup)
it('contributes the logo and Home link without project services', () => {
  const router = createMemoryRouter([{ path: '*', element: <AppLogoLink /> }], {
    initialEntries: ['/home'],
  })
  render(<RouterProvider router={router} />)
  fireEvent.click(screen.getByRole('link', { name: 'Projects' }))
  expect(router.state.location.pathname).toBe(PATHS.HOME)
})

it('runs the host callback before following the Home link', () => {
  const onHomeNavigate = vi.fn()
  const router = createMemoryRouter(
    [
      {
        path: '*',
        element: <AppLogoLink onHomeNavigate={onHomeNavigate} />,
      },
    ],
    { initialEntries: ['/file/current'] }
  )
  render(<RouterProvider router={router} />)
  fireEvent.click(screen.getByRole('link', { name: 'Projects' }))
  expect(onHomeNavigate).toHaveBeenCalledOnce()
  expect(router.state.location.pathname).toBe(PATHS.HOME)
})

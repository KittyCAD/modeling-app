import { testNavigation, TestView } from '@src/test-setup/navigation'
import { AppLogoLink } from '@src/lib/appLogo/AppLogoLink'
import { PATHS } from '@src/lib/navigation/paths'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'

afterEach(cleanup)
it('contributes the logo and Home link without project services', () => {
  const router = testNavigation([{ path: '*', element: <AppLogoLink /> }], {
    initialEntries: ['/local/current'],
  })
  render(<TestView router={router} />)
  fireEvent.click(screen.getByRole('link', { name: 'Projects' }))
  expect(router.entry.pathname).toBe(PATHS.HOME)
  expect(router.entry.search).toBe('?workspace=home.dashboard')
  expect(router.entry.state).toMatchObject({ newWorkspaceTab: 'home' })
})

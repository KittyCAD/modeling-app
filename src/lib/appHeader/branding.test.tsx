import { Link } from '@src/lib/navigation/NavigationView'
import { TestNavigation } from '@src/test-setup/navigation'
import { workspaceHeaderItems } from '@src/lib/appHeader/registry/workspaceHeaderItems'
import { AppHeader } from '@src/lib/appHeader/AppHeader'
import { APP_NAME } from '@src/lib/constants'
import { appHeaderStartItemsFacet } from '@src/lib/appHeader/registry/contract'
import accountMenu from '@src/lib/auth/registry/accountMenu'
import appLogoExtension from '@src/lib/appLogo/registry'
import { act, cleanup, render, screen } from '@testing-library/react'
import {
  authService,
  type AuthRegistryService,
} from '@src/lib/auth/registry/contract'
import { contribute, provide, Registry, slot } from 'plankton'
import { afterEach, expect, it, vi } from 'vitest'

let registry: Registry
vi.mock('@src/lib/boot', () => ({
  useApp: () => ({ registry }),
}))
afterEach(async () => {
  cleanup()
  await registry.dispose()
})

it('can omit or replace the logo without removing header identity or account actions', async () => {
  registry = new Registry()
  const branding = slot([])
  await registry.configure([
    accountMenu,
    branding,
    [
      provide(authService, {
        useUser: () => undefined,
        send: vi.fn(),
      } as unknown as AuthRegistryService),
    ],
  ])
  render(
    <TestNavigation>
      <AppHeader items={workspaceHeaderItems(registry)} />
    </TestNavigation>
  )
  expect(
    screen.queryByRole('link', { name: 'Projects' })
  ).not.toBeInTheDocument()
  expect(screen.getByText(APP_NAME)).toBeVisible()
  expect(screen.getByTestId('user-sidebar-toggle')).toBeVisible()

  await act(async () => {
    await registry.replace(branding, [appLogoExtension])
  })
  expect(screen.getByRole('link', { name: 'Projects' })).toHaveAttribute(
    'href',
    '/'
  )

  await act(async () => {
    await registry.replace(branding, [
      contribute(appHeaderStartItemsFacet, () => ({
        id: 'app.home',
        order: -100,
        Component: () => <Link to="/home">Customer workspace</Link>,
      })),
    ])
  })
  expect(
    screen.queryByRole('link', { name: 'Projects' })
  ).not.toBeInTheDocument()
  expect(screen.getByRole('link', { name: 'Customer workspace' })).toBeVisible()
  expect(screen.getByText(APP_NAME)).toBeVisible()
  expect(screen.getByTestId('user-sidebar-toggle')).toBeVisible()
})

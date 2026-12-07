import { APP_NAME } from '@src/lib/constants'
import { AppHeaderFrame } from '@src/components/AppHeaderFrame'
import { testFileOperations } from '@src/lib/fileSystem/testScheduler'
import { appHeaderStartItemsFacet } from '@src/registry/contracts/appHeader'
import appHeaderExtension from '@src/registry/extensions/appHeader'
import appLogoExtension from '@src/registry/extensions/appLogo'
import { act, cleanup, render, screen } from '@testing-library/react'
import {
  authService,
  type AuthRegistryService,
} from '@src/registry/contracts/auth'
import { fileOperationsService } from '@src/registry/contracts/fileOperations'
import { contribute, provide, Registry, slot } from 'plankton'
import { Link, MemoryRouter } from 'react-router-dom'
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
    appHeaderExtension,
    branding,
    [
      provide(authService, {
        useUser: () => undefined,
        send: vi.fn(),
      } as unknown as AuthRegistryService),
      provide(fileOperationsService, testFileOperations),
    ],
  ])
  render(
    <MemoryRouter>
      <AppHeaderFrame context={{ type: 'home' }} />
    </MemoryRouter>
  )
  expect(
    screen.queryByRole('link', { name: 'Projects' })
  ).not.toBeInTheDocument()
  expect(screen.getByText(APP_NAME)).toBeVisible()
  expect(screen.getByRole('button', { name: 'User menu' })).toBeVisible()

  await act(async () => {
    await registry.replace(branding, [appLogoExtension])
  })
  expect(screen.getByRole('link', { name: 'Projects' })).toHaveAttribute(
    'href',
    '/home'
  )

  await act(async () => {
    await registry.replace(branding, [
      contribute(appHeaderStartItemsFacet, () => ({
        id: 'customer.home',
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
  expect(screen.getByRole('button', { name: 'User menu' })).toBeVisible()
})

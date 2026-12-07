import { signal } from '@preact/signals-core'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import { AppHeaderView } from '@src/components/AppHeaderView'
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

it('can omit or replace the logo without removing the project and account menus', async () => {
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
  const session: OpenProjectSession = {
    signal: new AbortController().signal,
    project: signal({
      contents: { name: 'Bracket', path: '/project', children: [] },
      metadata: { title: 'Bracket', readWriteAccess: false },
    }),
    files: { readBytes: vi.fn(), read: vi.fn(), write: vi.fn() },
  }
  render(
    <MemoryRouter>
      <AppHeaderView
        context={{
          type: 'project',
          session,
          settingsBasePath: '/project/part',
        }}
      />
    </MemoryRouter>
  )
  expect(
    screen.queryByRole('link', { name: 'Projects' })
  ).not.toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Bracket' })).toBeVisible()
  expect(screen.getByTestId('user-sidebar-toggle')).toBeVisible()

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
  expect(screen.getByRole('button', { name: 'Bracket' })).toBeVisible()
  expect(screen.getByTestId('user-sidebar-toggle')).toBeVisible()
})

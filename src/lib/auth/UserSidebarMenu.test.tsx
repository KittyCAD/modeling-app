import { signal } from '@preact/signals-core'
import {
  authService,
  type AuthRegistryService,
} from '@src/lib/auth/registry/contract'
import accountMenu from '@src/lib/auth/registry/accountMenu'
import type { ZDSProject } from '@src/lib/projectSession'
import { appHeaderEndItemsFacet } from '@src/lib/appHeader/registry/contract'
import {
  projectSession,
  type ProjectSessionService,
} from '@src/registry/contracts/projectSession'
import { routerService } from '@src/registry/contracts/router'
import { createRouterRegistryService } from '@src/registry/extensions/router'
import { RouterServiceSync } from '@src/registry/extensions/router/RouterServiceSync'
import { fireEvent, render, screen } from '@testing-library/react'
import { provide, Registry } from 'plankton'
import { RouterProvider, createMemoryRouter } from 'react-router-dom'
import { expect, it, vi } from 'vitest'

vi.mock('@src/lib/isDesktop', () => ({ isDesktop: vi.fn(() => false) }))
vi.mock('@src/hooks/usePlatform', () => ({ default: () => 'macos' }))

it.each([
  ['/home', 'User settings', '/home/settings?tab=user'],
  [
    '/home?workspace=design&sort_by=name',
    'User settings',
    '/home/settings?workspace=design&sort_by=name&tab=user',
  ],
  [
    '/home?workspace=home.dashboard',
    'Keyboard shortcuts',
    '/home/settings?workspace=home.dashboard&tab=keybindings',
  ],
  [
    '/local/%2Fproject',
    'Keyboard shortcuts',
    '/local/%2Fproject/settings?tab=keybindings',
  ],
])(
  'opens the selected account settings section from %s',
  async (path, menuItem, expected) => {
    const registry = new Registry()
    const routing = createRouterRegistryService()
    await registry.configure([
      accountMenu,
      provide(routerService, routing),
      provide(authService, { useUser: () => undefined } as AuthRegistryService),
      provide(projectSession, {
        project: signal({
          executingPathSignal: signal(signal('/project/main.kcl')),
        } as unknown as ZDSProject),
      } as ProjectSessionService),
    ])
    const [{ Component }] = registry.get(appHeaderEndItemsFacet)
    const router = createMemoryRouter(
      [
        {
          path: '*',
          element: (
            <>
              <RouterServiceSync router={routing} />
              <Component className="" />
            </>
          ),
        },
      ],
      { initialEntries: [path] }
    )
    const view = render(<RouterProvider router={router} />)
    try {
      fireEvent.click(screen.getByTestId('user-sidebar-toggle'))
      fireEvent.click(
        screen.getByRole('button', { name: new RegExp(menuItem) })
      )
      expect(
        router.state.location.pathname + router.state.location.search
      ).toBe(expected)
      expect(screen.queryByTestId('user-dropdown')).not.toBeInTheDocument()
    } finally {
      view.unmount()
      router.dispose()
      await registry.dispose()
    }
  }
)

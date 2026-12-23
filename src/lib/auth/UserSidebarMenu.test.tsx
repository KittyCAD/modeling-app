import { TestView, testNavigation } from '@src/test-setup/navigation'
import { signal } from '@preact/signals-core'
import {
  type AuthRegistryService,
  authService,
} from '@src/lib/auth/registry/contract'
import accountMenu from '@src/lib/auth/registry/accountMenu'
import type { ZDSProject } from '@src/lib/projectSession'
import { appHeaderEndItemsFacet } from '@src/lib/appHeader/registry/contract'
import {
  type ProjectSessionService,
  projectSession,
} from '@src/registry/contracts/projectSession'
import { routerService } from '@src/lib/navigation/registry/contract'
import { createNavigationService } from '@src/lib/navigation/registry/service'
import { fireEvent, render, screen } from '@testing-library/react'
import { type CapabilityOf, provide, Registry } from 'plankton'
import { afterEach, expect, it, vi } from 'vitest'
import openWindow from '@src/lib/openWindow'
import { withSiteBaseURL } from '@src/lib/withBaseURL'
import { workspaceTabsService } from '@src/lib/workspaces/registry/contract'
import type { WebContentSendPayload } from '@src/menu/channels'

vi.mock('@src/lib/isDesktop', () => ({ isDesktop: vi.fn(() => false) }))
vi.mock('@src/hooks/usePlatform', () => ({ default: () => 'macos' }))
vi.mock('@src/lib/openWindow', () => ({
  default: vi.fn(async () => {}),
  openExternalBrowserIfDesktop: vi.fn(),
}))

afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

it.each([
  ['/home', 'User settings', '/home?settings=user'],
  [
    '/local/%2Fproject',
    'Keyboard shortcuts',
    '/local/%2Fproject?settings=keybindings',
  ],
])(
  'opens the selected account settings section from %s',
  async (path, menuItem, expected) => {
    const registry = new Registry()
    const routing = createNavigationService()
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
    const router = testNavigation(
      [
        {
          path: '*',
          element: (
            <>
              <Component className="" />
            </>
          ),
        },
      ],
      { initialEntries: [path] }
    )
    const view = render(<TestView service={routing} router={router} />)
    try {
      fireEvent.click(screen.getByTestId('user-sidebar-toggle'))
      fireEvent.click(
        screen.getByRole('button', { name: new RegExp(menuItem) })
      )
      expect(router.entry.pathname + router.entry.search).toBe(expected)
      expect(screen.queryByTestId('user-dropdown')).not.toBeInTheDocument()
    } finally {
      view.unmount()
      router.dispose()
      await registry.dispose()
    }
  }
)

it.each([true, false])(
  'handles the native account menu when signed in is %s',
  async (signedIn) => {
    const listeners = new Set<(data: WebContentSendPayload) => void>()
    vi.stubGlobal('electron', {
      menuOn: (listener: (data: WebContentSendPayload) => void) => {
        listeners.add(listener)
        return () => listeners.delete(listener)
      },
    })
    const openGlobal = vi.fn(async () => {})
    const registry = new Registry()
    await registry.configure([
      accountMenu,
      provide(authService, {
        isLoggedIn: signal(signedIn),
      } as unknown as AuthRegistryService),
      provide(workspaceTabsService, {
        openGlobal,
      } as unknown as CapabilityOf<typeof workspaceTabsService>),
    ])
    for (const listener of listeners)
      listener({ menuLabel: 'Help.Manage account' })
    if (signedIn) {
      expect(openGlobal).toHaveBeenCalledExactlyOnceWith(
        'account',
        'account.profile'
      )
      expect(openWindow).not.toHaveBeenCalled()
    } else {
      expect(openGlobal).not.toHaveBeenCalled()
      expect(openWindow).toHaveBeenCalledExactlyOnceWith(
        withSiteBaseURL('/account')
      )
    }
    await registry.dispose()
    expect(listeners.size).toBe(0)
  }
)

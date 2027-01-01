import { testNavigation, TestView } from '@src/test-setup/navigation'
import { Auth } from '@src/Auth'
import { SessionExpiredDialogHostContent } from '@src/components/SessionExpiredDialog'
import { saveBrowserApiSubdomain, updateEnvironment } from '@src/env'
import { useAuthNavigation } from '@src/hooks/useAuthNavigation'
import {
  IMMEDIATE_SIGN_IN_IF_NECESSARY_QUERY_PARAM,
  SESSION_EXPIRED_SIGN_IN_ROUTE_STATE_KEY,
} from '@src/lib/constants'
import type * as DesktopModule from '@src/lib/desktop'
import { PATHS } from '@src/lib/navigation/paths'
import {
  clearSessionExpiredNotice,
  fetchWithSessionExpiration,
  sessionExpiredNotice,
} from '@src/lib/sessionExpired'
import { Themes } from '@src/lib/theme'
import { withSiteBaseURL } from '@src/lib/withBaseURL'
import {
  type AuthRegistryService,
  authService,
  provideAuthSessionExpiredListener,
} from '@src/lib/auth/registry/contract'
import authRegistryItem from '@src/lib/auth/registry'
import SignIn from '@src/routes/SignIn'
import { authEntry, generateSignInUrl } from '@src/lib/auth/navigation'
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react'
import { Registry } from 'plankton'
import { useMemo, useState } from 'react'
import { afterEach, describe, expect, test, vi } from 'vitest'

const sessionExpiredDialogSpecMocks = vi.hoisted<{
  app: unknown
  readEnvironmentFile: ReturnType<typeof vi.fn>
  readEnvironmentConfigurationApiSubdomain: ReturnType<typeof vi.fn>
  writeEnvironmentFile: ReturnType<typeof vi.fn>
  toast: {
    error: ReturnType<typeof vi.fn>
    success: ReturnType<typeof vi.fn>
  }
}>(() => ({
  app: undefined,
  readEnvironmentFile: vi.fn().mockResolvedValue(''),
  readEnvironmentConfigurationApiSubdomain: vi.fn().mockResolvedValue(''),
  writeEnvironmentFile: vi.fn().mockResolvedValue(undefined),
  toast: {
    error: vi.fn(),
    success: vi.fn(),
  },
}))

vi.mock('@src/lib/boot', () => ({
  useApp: () => sessionExpiredDialogSpecMocks.app,
}))

vi.mock('@src/lib/desktop', async (importOriginal) => ({
  ...(await importOriginal<typeof DesktopModule>()),
  readEnvironmentConfigurationApiSubdomain:
    sessionExpiredDialogSpecMocks.readEnvironmentConfigurationApiSubdomain,
  readEnvironmentFile: sessionExpiredDialogSpecMocks.readEnvironmentFile,
  writeEnvironmentFile: sessionExpiredDialogSpecMocks.writeEnvironmentFile,
}))

vi.mock('react-hot-toast', () => ({
  default: sessionExpiredDialogSpecMocks.toast,
}))

type AuthStateName =
  | 'checkIfLoggedIn'
  | 'loggedIn'
  | 'sessionExpired'
  | 'loggedOut'
type AuthEvent = Parameters<AuthRegistryService['send']>[0]

const sentAuthEvents: AuthEvent[] = []
const originalElectron = window.electron
let expireFakeAuthSession: (() => void) | undefined
let registry: Registry | undefined

const fakeSettings = {
  useSettings: () => ({
    app: {
      theme: {
        current: Themes.Light,
      },
    },
  }),
}

const fakeUserResponse = {
  id: 'test-user-id',
  name: 'Expired Session Tester',
  email: 'expired-session@example.com',
  image: '',
  created_at: '2026-08-03T12:00:00.000Z',
  updated_at: '2026-08-03T12:00:00.000Z',
  can_train_on_data: false,
  is_onboarded: true,
  is_service_account: false,
  deletion_scheduled: false,
}

function createAuthSnapshot(stateName: AuthStateName) {
  return {
    context: {
      token: stateName === 'loggedIn' ? 'expired-token' : '',
    },
    matches: (value: string) => value === stateName,
  } as unknown as ReturnType<AuthRegistryService['useAuthState']>
}

function AuthShell({ children }: { children: React.ReactNode }) {
  const [authStateName, setAuthStateName] = useState<AuthStateName>('loggedIn')
  const auth = useMemo(
    () =>
      ({
        send: (event: AuthEvent) => {
          sentAuthEvents.push(event)
          if (event.type === 'Session expired') {
            setAuthStateName('sessionExpired')
          }
          if (event.type === 'Acknowledge session expired') {
            setAuthStateName('loggedOut')
          }
          if (event.type === 'Log in') {
            setAuthStateName('loggedIn')
          }
        },
        sessionExpiredNotice,
        clearSessionExpiredNotice,
        useAuthState: () => createAuthSnapshot(authStateName),
      }) as AuthRegistryService,
    [authStateName]
  )

  expireFakeAuthSession = () => {
    if (authStateName === 'loggedIn') {
      auth.send({ type: 'Session expired' })
    }
  }

  sessionExpiredDialogSpecMocks.app = {
    auth,
    settings: fakeSettings,
  }

  return (
    <>
      <SessionExpiredDialogHostContent auth={auth} />
      {children}
    </>
  )
}

function AuthNavigation({ children }: { children: React.ReactNode }) {
  useAuthNavigation()
  return children
}

afterEach(async () => {
  cleanup()
  vi.useRealTimers()
  await registry?.dispose()
  registry = undefined
  clearSessionExpiredNotice()
  updateEnvironment(null)
  sessionExpiredDialogSpecMocks.readEnvironmentConfigurationApiSubdomain.mockResolvedValue(
    ''
  )
  expireFakeAuthSession = undefined
  sentAuthEvents.length = 0
  sessionExpiredDialogSpecMocks.app = undefined
  saveBrowserApiSubdomain('')
  window.electron = originalElectron
  vi.unstubAllGlobals()
})

describe('SessionExpiredDialog', () => {
  test('restarts desktop sign-in against the configured API preview', async () => {
    const verificationUri = 'https://zoo.dev/device?code=ABCD-EFGH'
    const startDeviceFlow = vi.fn().mockResolvedValue({
      userCode: 'ABCD-EFGH',
      verificationUri,
    })
    const login = Promise.withResolvers<string>()
    const loginWithDeviceFlow = vi.fn(() => login.promise)
    const openExternal = vi.fn().mockResolvedValue(undefined)
    window.electron = {
      createFallbackMenu: vi.fn().mockResolvedValue(undefined),
      disableMenu: vi.fn().mockResolvedValue(undefined),
      menuOn: vi.fn(() => vi.fn()),
      startDeviceFlow,
      loginWithDeviceFlow,
      openExternal,
    } as unknown as Window['electron']
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async (input) => {
        const url = input instanceof Request ? input.url : String(input)
        if (url.includes('/user/projects')) {
          return new Response('', { status: 401 })
        }

        return new Response(JSON.stringify(fakeUserResponse), {
          headers: {
            'content-type': 'application/json',
          },
        })
      })
    )
    registry = new Registry()
    await registry.configure([
      provideAuthSessionExpiredListener(
        'test-session-expired-dialog-listener',
        () => expireFakeAuthSession?.()
      ),
      authRegistryItem,
    ])
    registry.required(authService)
    const router = testNavigation(
      [
        {
          path: '*',
          element: (
            <AuthShell>
              <div>Modeling workspace</div>
            </AuthShell>
          ),
        },
        {
          path: '/signin',
          element: (
            <AuthShell>
              <SignIn />
            </AuthShell>
          ),
        },
      ],
      {
        initialEntries: ['/local/project/main.kcl'],
      }
    )

    render(<TestView router={router} />)

    await act(async () => {
      await fetchWithSessionExpiration('/user/projects')
    })

    expect(
      await screen.findByRole('dialog', { name: /session expired/i })
    ).toBeInTheDocument()
    const accountLink = screen.getByRole('link', {
      name: /check your account standing/i,
    })
    expect(accountLink).toHaveAttribute('href', withSiteBaseURL('/account'))
    expect(accountLink.closest('p')).toHaveTextContent(
      'If this keeps happening, check your account standing.'
    )

    sessionExpiredDialogSpecMocks.readEnvironmentConfigurationApiSubdomain.mockResolvedValue(
      'api-review'
    )
    const signInAgain = screen.getByRole('button', { name: /sign in again/i })
    expect(signInAgain).toHaveFocus()
    fireEvent.click(signInAgain)

    await waitFor(() => {
      expect(router.entry.pathname).toBe(PATHS.SIGN_IN)
    })
    expect(router.entry.state).toEqual({
      [SESSION_EXPIRED_SIGN_IN_ROUTE_STATE_KEY]: true,
    })
    const reopen = await screen.findByRole('button', {
      name: 'Open browser again',
    })
    fireEvent.click(reopen)
    await waitFor(() =>
      expect(openExternal).toHaveBeenCalledExactlyOnceWith(verificationUri)
    )

    const writeText = vi
      .fn()
      .mockRejectedValueOnce(new Error('Clipboard unavailable'))
      .mockResolvedValue(undefined)
    vi.stubGlobal('navigator', {
      userAgent: navigator.userAgent,
      clipboard: { writeText },
    })
    const copy = screen.getByRole('button', { name: 'Copy sign-in link' })
    fireEvent.click(copy)
    const manualLink = await screen.findByRole('textbox', {
      name: 'Sign-in link',
    })
    expect(manualLink).toHaveValue(verificationUri)
    expect(manualLink).toHaveAttribute('readonly')
    fireEvent.click(copy)
    await waitFor(() => expect(manualLink).not.toBeInTheDocument())
    expect(writeText).toHaveBeenLastCalledWith(verificationUri)
    expect(screen.getByText('ABCD-EFGH')).toBeVisible()
    expect(startDeviceFlow).toHaveBeenCalledExactlyOnceWith(
      'https://api-review.dev.zoo.dev'
    )
    expect(loginWithDeviceFlow).toHaveBeenCalledOnce()

    await act(async () => {
      login.resolve('fresh-token')
    })
    expect(sentAuthEvents).toContainEqual({ type: 'Session expired' })
    expect(sentAuthEvents).toContainEqual({
      type: 'Acknowledge session expired',
    })
    expect(sentAuthEvents).toContainEqual({
      type: 'Log in',
      token: 'fresh-token',
    })
  })
})

function stubPreviewLocation() {
  const previewUrl = Object.assign(
    new URL('https://test.vercel.dev.zoo.dev/'),
    { reload: vi.fn() }
  )
  vi.stubGlobal('window', {
    ...window,
    electron: undefined,
    navigator: window.navigator,
    localStorage: window.localStorage,
    location: previewUrl,
  })
  return previewUrl
}

test('a saved API override keeps browser sign-in on the app after a failed login', async () => {
  const previewUrl = stubPreviewLocation()
  expect(saveBrowserApiSubdomain('api-typo')).toBeUndefined()
  sessionExpiredDialogSpecMocks.app = {
    auth: { useAuthState: () => createAuthSnapshot('loggedOut') },
    settings: fakeSettings,
  }
  const router = testNavigation(
    [
      {
        path: '/',
        element: (
          <AuthNavigation>
            <div>Modeling workspace</div>
          </AuthNavigation>
        ),
      },
      {
        path: PATHS.SIGN_IN,
        element: (
          <AuthNavigation>
            <SignIn />
          </AuthNavigation>
        ),
      },
    ],
    {
      initialEntries: [`/?${IMMEDIATE_SIGN_IN_IF_NECESSARY_QUERY_PARAM}`],
    }
  )

  render(<TestView router={router} />)

  fireEvent.click(
    await screen.findByRole('button', { name: 'Clear API override' })
  )
  expect(previewUrl.reload).toHaveBeenCalledOnce()
  expect(window.localStorage.getItem('zds-api-subdomain-override')).toBeNull()
  expect(router.entry.pathname).toBe(PATHS.SIGN_IN)
  expect(previewUrl.href).toBe('https://test.vercel.dev.zoo.dev/')
})

test.each([true, false])(
  'shows startup recovery after a slow connection when an override is set: %s',
  async (hasOverride) => {
    vi.useFakeTimers()
    const previewUrl = stubPreviewLocation()
    if (hasOverride) expect(saveBrowserApiSubdomain('api-typo')).toBeUndefined()
    sessionExpiredDialogSpecMocks.app = {
      auth: { useAuthState: () => createAuthSnapshot('checkIfLoggedIn') },
    }

    render(<Auth />)
    const clear = () =>
      screen.queryByRole('button', { name: 'Clear API override' })
    expect(clear()).not.toBeInTheDocument()

    await act(() => vi.advanceTimersByTimeAsync(4000))
    expect(
      screen.getByText(/connecting is taking longer than expected/i)
    ).toBeVisible()
    if (hasOverride) {
      await act(async () =>
        fireEvent.click(
          screen.getByRole('button', { name: 'Clear API override' })
        )
      )
      expect(previewUrl.reload).toHaveBeenCalledOnce()
      expect(
        window.localStorage.getItem('zds-api-subdomain-override')
      ).toBeNull()
    } else {
      expect(clear()).not.toBeInTheDocument()
    }
  }
)

test('sign-in after clearing an API override preserves the shared project URL', () => {
  const previewUrl = new URL('https://test.vercel.dev.zoo.dev/signin')
  const projectUrl = `${previewUrl.origin}/project/remote-123?source=shared%2Blink`
  previewUrl.searchParams.set('callbackUrl', projectUrl)
  vi.stubGlobal('window', { ...window, location: previewUrl })

  const signInUrl = new URL(
    generateSignInUrl(authEntry(previewUrl, previewUrl.origin).callback)
  )
  expect(signInUrl.searchParams.get('callbackUrl')).toBe(projectUrl)
})

import type { IElectronAPI } from '@root/interface'
import { ActionButton } from '@src/components/ActionButton'
import { CustomIcon } from '@src/components/CustomIcon'
import { Logo } from '@src/components/Logo'
import { AutoUpdateStatus } from '@src/components/StatusBar/AutoUpdateStatus'
import env, { updateEnvironment } from '@src/env'
import { ApiOverrideRecovery } from '@src/lib/auth/ApiOverrideRecovery'
import { SignInAlertIcon } from '@src/lib/auth/SignInAlertIcon'
import { noAutofillInputProps } from '@src/lib/autofill'
import { useApp } from '@src/lib/boot'
import {
  ClientErrorCode,
  errorToMessage,
  reportClientError,
} from '@src/lib/clientErrors'
import { APP_NAME } from '@src/lib/constants'
import {
  readEnvironmentConfigurationApiSubdomain,
  readEnvironmentFile,
  writeEnvironmentFile,
} from '@src/lib/desktop'
import { isDesktop } from '@src/lib/isDesktop'
import openWindow, { openExternalBrowserIfDesktop } from '@src/lib/openWindow'
import { mark } from '@src/lib/performance'
import { darkModeMatcher, Themes } from '@src/lib/theme'
import { reportRejection } from '@src/lib/trap'
import { returnSelfOrGetHostNameFromURL, toSync } from '@src/lib/utils'
import { withAPIBaseURL } from '@src/lib/withBaseURL'
import { AdvancedSignInOptions } from '@src/routes/AdvancedSignInOptions'
import { APP_VERSION } from '@src/lib/appVersion'
import type { CSSProperties } from 'react'
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import toast from 'react-hot-toast'
import { useReducedMotion } from '@src/lib/settings/ReduceMotionContext'
import { useAuthEntry } from '@src/lib/navigation/routeInputs'

const failures = {
  environmentError:
    'Could not load the selected environment. Check the domain and try again.',
  startError: 'Could not start sign-in. Check your connection and try again.',
  approvalError: 'Sign-in was not completed. Try again to get a new code.',
}

let didReadFromDiskCacheForEnvironment = false

const SignIn = () => {
  const { auth, fileOperations } = useApp()
  const { signInUrl, restartDeviceFlow, leaveForSignIn } = useAuthEntry()
  const [starting, setStarting] = useState(false)
  const [failure, setFailure] = useState('')
  const [userCode, setUserCode] = useState('')
  const [verificationUri, setVerificationUri] = useState('')
  const signInAttemptRef = useRef(0)
  const autoSignInAttemptedRef = useRef(false)

  // Last saved environment
  // TODO: Reduce this logic
  const lastSelectedEnvironmentName = env().VITE_ZOO_BASE_DOMAIN || ''
  const [selectedEnvironment, setSelectedEnvironment] = useState(
    lastSelectedEnvironmentName
  )

  // See if the user added a real URL if they did, auto take the hostname!
  const setSelectedEnvironmentFormatter = (requestedEnvironment: string) => {
    const requestedEnvironmentFormatted =
      returnSelfOrGetHostNameFromURL(requestedEnvironment)
    setSelectedEnvironment(requestedEnvironmentFormatted)
  }

  const reportSignInClientError = ({
    code,
    error,
    message,
    dedupeKeyPrefix,
    extra,
    suppressWhenOffline,
  }: {
    code: ClientErrorCode
    error?: unknown
    message?: string
    dedupeKeyPrefix: string
    extra?: Record<string, unknown>
    suppressWhenOffline?: boolean
  }) => {
    const online =
      typeof navigator === 'undefined' ? undefined : navigator.onLine
    if (suppressWhenOffline && online === false) return

    const reportMessage = message ?? errorToMessage(error, 'Unknown auth error')

    void reportClientError({
      code,
      message: reportMessage,
      error,
      dedupeKey: `${dedupeKeyPrefix}:${selectedEnvironment}:${reportMessage}`,
      extra: {
        source: 'SignIn',
        selectedEnvironment,
        isDesktop: isDesktop(),
        ...extra,
        online,
      },
    })
  }

  const commitEnvironmentChange = (requestedEnvironment: string) => {
    const electron = window.electron
    if (!electron) return
    const requestedEnvironmentFormatted =
      returnSelfOrGetHostNameFromURL(requestedEnvironment)
    void (async () => {
      const persistedEnvironment = await readEnvironmentFile(
        fileOperations
      ).catch(() => '')
      if (requestedEnvironmentFormatted === persistedEnvironment) {
        return
      }
      await writeEnvironmentFile(
        fileOperations,
        requestedEnvironmentFormatted
      ).catch(reportRejection)
      window.location.reload()
    })()
  }

  useEffect(() => {
    const electron = window.electron
    if (!electron) {
      return
    }

    electron.createFallbackMenu().catch(reportRejection)
    // Disable these since they cannot be accessed within the sign in page.
    electron.disableMenu('Help.Show all commands').catch(reportRejection)
  }, [])

  useEffect(() => {
    if (!didReadFromDiskCacheForEnvironment) {
      didReadFromDiskCacheForEnvironment = true
      readEnvironmentFile(fileOperations)
        .then((environment) => {
          if (environment) {
            setSelectedEnvironmentFormatter(environment)
            return environment
          }
        })
        .then(() => {
          // Environment loaded from disk
        })
        .catch(reportRejection)
    }
  }, [fileOperations])

  const signInDesktop = async (electron: IElectronAPI) => {
    const signInAttempt = signInAttemptRef.current + 1
    signInAttemptRef.current = signInAttempt
    setStarting(true)
    setFailure('')
    const requestedEnvironment = selectedEnvironment.trim()
    const apiSubdomain = await readEnvironmentConfigurationApiSubdomain(
      fileOperations,
      requestedEnvironment
    ).catch((error) => {
      if (signInAttemptRef.current === signInAttempt) reportRejection(error)
      return undefined
    })
    if (signInAttemptRef.current !== signInAttempt) return
    if (apiSubdomain === undefined) {
      setStarting(false)
      setFailure(failures.environmentError)
      return
    }
    updateEnvironment(requestedEnvironment, apiSubdomain)
    mark('config/env', {
      name: 'config/env',
      startTime: performance.now(),
      entryType: 'mark',
      detail: {
        env: {
          NODE_ENV: env().NODE_ENV,
          VITE_ZOO_BASE_DOMAIN: env().VITE_ZOO_BASE_DOMAIN,
          VITE_ZOO_API_BASE_URL: env().VITE_ZOO_API_BASE_URL,
          VITE_KITTYCAD_WEBSOCKET_URL: env().VITE_KITTYCAD_WEBSOCKET_URL,
          VITE_ZOOKEEPER_WEBSOCKET_URL: env().VITE_ZOOKEEPER_WEBSOCKET_URL,
        },
      },
    })
    setUserCode('')
    setVerificationUri('')

    // We want to invoke our command to login via device auth.
    const deviceFlowAuthorization = await electron
      .startDeviceFlow(withAPIBaseURL(''))
      .catch((error) => {
        if (signInAttemptRef.current === signInAttempt) {
          reportError(error)
          reportSignInClientError({
            code: ClientErrorCode.AuthDeviceFlowStartError,
            error,
            dedupeKeyPrefix: 'SignIn:device-flow-start',
            suppressWhenOffline: true,
            extra: {
              requestedEnvironment,
            },
          })
        }
      })
    if (signInAttemptRef.current !== signInAttempt) return
    setStarting(false)
    if (!deviceFlowAuthorization) {
      console.error(
        'No device flow authorization received while trying to log in'
      )
      reportSignInClientError({
        code: ClientErrorCode.AuthDeviceFlowStartError,
        message: 'No device flow authorization received while trying to log in',
        dedupeKeyPrefix: 'SignIn:device-flow-start-empty',
        suppressWhenOffline: true,
        extra: {
          requestedEnvironment,
        },
      })
      setFailure(failures.startError)
      return
    }
    setUserCode(deviceFlowAuthorization.userCode)
    setVerificationUri(deviceFlowAuthorization.verificationUri)

    // Now that we have the user code, we can kick off the final login step.
    const token = await electron.loginWithDeviceFlow().catch((error) => {
      if (signInAttemptRef.current === signInAttempt) {
        reportError(error)
        reportSignInClientError({
          code: ClientErrorCode.AuthDeviceFlowLoginError,
          error,
          dedupeKeyPrefix: 'SignIn:device-flow-login',
          suppressWhenOffline: true,
          extra: {
            requestedEnvironment,
            hasUserCode: Boolean(deviceFlowAuthorization.userCode),
            hasVerificationUri: Boolean(
              deviceFlowAuthorization.verificationUri
            ),
          },
        })
      }
    })
    if (signInAttemptRef.current !== signInAttempt) return
    if (!token) {
      console.error('No token received while trying to log in')
      reportSignInClientError({
        code: ClientErrorCode.AuthDeviceFlowLoginError,
        message: 'No token received while trying to log in',
        dedupeKeyPrefix: 'SignIn:device-flow-login-empty',
        suppressWhenOffline: true,
        extra: {
          requestedEnvironment,
          hasUserCode: Boolean(deviceFlowAuthorization.userCode),
          hasVerificationUri: Boolean(deviceFlowAuthorization.verificationUri),
        },
      })
      setUserCode('')
      setVerificationUri('')
      setFailure(failures.approvalError)
      return
    }

    auth.send({ type: 'Log in', token })
  }

  useEffect(() => {
    const electron = window.electron
    if (autoSignInAttemptedRef.current || !electron || !restartDeviceFlow) {
      return
    }

    autoSignInAttemptedRef.current = true
    void signInDesktop(electron)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- The router state is a one-shot intent to start desktop sign-in with the current environment.
  }, [restartDeviceFlow])

  const cancelSignIn = async () => {
    signInAttemptRef.current += 1
    await window.electron?.cancelDeviceFlow().catch(reportRejection)
    auth.send({ type: 'Log out' })
    setUserCode('')
    setVerificationUri('')
  }

  return (
    <main
      className="bg-2 text-default h-screen p-1.5"
      style={
        isDesktop() ? ({ WebkitAppRegion: 'drag' } as CSSProperties) : undefined
      }
    >
      <div className="bg-default h-full rounded-[10px] overflow-y-auto [scrollbar-gutter:stable_both-edges]">
        <div className="mx-auto flex min-h-full max-w-5xl flex-col px-5 sm:px-10">
          <header className="min-h-12 flex items-center justify-end gap-2 text-xs text-2">
            {isDesktop() && (
              <>
                <span>v{APP_VERSION}</span>
                <div className="[-webkit-app-region:no-drag]">
                  <AutoUpdateStatus tooltipPosition="bottom-left" />
                </div>
              </>
            )}
          </header>
          <div className="my-auto grid items-center justify-items-center gap-4 py-3 md:gap-10 md:py-8 md:grid-cols-2 [-webkit-app-region:no-drag]">
            <section className="flex w-full min-w-0 max-w-sm flex-col items-start gap-5">
              <h1 className="flex items-center gap-3 text-2xl font-medium tracking-tight sm:text-3xl">
                <Logo
                  aria-label="Zoo"
                  role="img"
                  className="h-7 w-auto text-primary sm:h-8"
                />
                {APP_NAME}
              </h1>
              {window.electron ? (
                userCode ? (
                  <div className="flex w-full flex-col gap-4">
                    <div role="status" className="flex flex-col gap-3">
                      <h2 className="text-lg font-medium">
                        Continue in your browser
                      </h2>
                      <p className="text-balance text-sm text-2">
                        Check that the code in your browser matches this one
                        before you approve sign-in.
                      </p>
                      <p
                        className="rounded-md bg-2 py-4 text-center font-mono text-2xl font-medium tracking-widest break-all select-text outline outline-1 -outline-offset-1 outline-primary"
                        data-testid="sign-in-user-code"
                      >
                        {userCode}
                      </p>
                    </div>
                    {verificationUri && (
                      <VerificationActions verificationUri={verificationUri} />
                    )}
                    <div className="flex items-center justify-between gap-2">
                      <p className="flex items-center gap-2 text-xs text-2">
                        <span
                          aria-hidden="true"
                          className="size-1.5 rounded-full bg-primary app-motion:animate-pulse"
                        />
                        Waiting for approval...
                      </p>
                      <ActionButton
                        Element="button"
                        variant="ghost"
                        onClick={toSync(cancelSignIn, reportRejection)}
                        data-testid="cancel-sign-in-button"
                      >
                        Cancel
                      </ActionButton>
                    </div>
                  </div>
                ) : (
                  <>
                    {failure ? (
                      <p
                        role="alert"
                        className="flex items-start gap-2 text-sm font-medium"
                      >
                        <SignInAlertIcon />
                        <span className="text-pretty">{failure}</span>
                      </p>
                    ) : (
                      <p className="text-balance text-sm text-2">
                        Sign in to your Zoo account in your browser.
                      </p>
                    )}
                    <div className="flex w-full flex-col gap-2">
                      <ActionButton
                        Element="button"
                        variant="accent"
                        size="lg"
                        disabled={starting}
                        aria-busy={starting}
                        onClick={() => {
                          if (window.electron)
                            void signInDesktop(window.electron).catch(
                              reportRejection
                            )
                        }}
                        data-testid="sign-in-button"
                      >
                        {starting
                          ? 'Starting sign-in...'
                          : failure
                            ? 'Try again'
                            : 'Sign in to Zoo'}
                        {!starting && (
                          <CustomIcon
                            name="arrowShortRight"
                            aria-hidden="true"
                          />
                        )}
                      </ActionButton>
                      {!starting && (
                        <AdvancedSignInOptions
                          selectedEnvironment={selectedEnvironment}
                          setSelectedEnvironment={
                            setSelectedEnvironmentFormatter
                          }
                          onEnvironmentCommit={commitEnvironmentChange}
                        />
                      )}
                    </div>
                  </>
                )
              ) : (
                <>
                  <p className="text-sm text-2 md:hidden">
                    Open Design Studio on a desktop or laptop to sign in and
                    start designing.
                  </p>
                  <div className="hidden w-full md:block">
                    <ActionButton
                      Element="link"
                      variant="accent"
                      size="lg"
                      className="w-full"
                      onClick={(event) => {
                        if (isDesktop())
                          return openExternalBrowserIfDesktop(signInUrl)(event)
                        if (
                          event.button !== 0 ||
                          event.ctrlKey ||
                          event.metaKey ||
                          event.altKey ||
                          event.shiftKey
                        )
                          return
                        event.preventDefault()
                        leaveForSignIn()
                      }}
                      to={signInUrl}
                      data-testid="sign-in-button"
                    >
                      Sign in to Zoo{' '}
                      <CustomIcon name="arrowShortRight" aria-hidden="true" />
                    </ActionButton>
                  </div>
                </>
              )}
              <ApiOverrideRecovery />
            </section>
            <IsogridTurntable />
          </div>
          <footer className="grid grid-cols-[auto_auto] flex-wrap items-center justify-center gap-1 py-3 text-2 sm:flex sm:gap-0 md:gap-1 [-webkit-app-region:no-drag]">
            {[
              ['CAD Samples', 'https://zoo.dev/aquarium?category=All'],
              ['KCL Documentation', 'https://zoo.dev/docs/kcl'],
              ['Zookeeper', 'https://zoo.dev/docs/zoo-design-studio/zookeeper'],
              ['API Overview', 'https://zoo.dev/docs#docs-api-overview'],
              ['GitHub', 'https://github.com/KittyCAD/modeling-app'],
              ['Discord', 'https://discord.gg/JQEpHR7Nt2'],
            ].map(([label, url]) => (
              <ActionButton
                key={label}
                Element="externalLink"
                variant="ghost"
                size="sm"
                to={url}
              >
                {label}
              </ActionButton>
            ))}
          </footer>
        </div>
      </div>
    </main>
  )
}

function VerificationActions({ verificationUri }: { verificationUri: string }) {
  const [showManualLink, setShowManualLink] = useState(false)

  const reopenSignIn = async () => {
    try {
      await openWindow(verificationUri)
    } catch {
      toast.error(
        'Could not open your browser. Copy the sign-in link instead.',
        {
          icon: <SignInAlertIcon />,
        }
      )
    }
  }

  const copySignInLink = async () => {
    try {
      await navigator.clipboard.writeText(verificationUri)
      setShowManualLink(false)
      toast.success('Sign-in link copied.')
    } catch {
      setShowManualLink(true)
    }
  }

  return (
    <>
      <div className="flex flex-wrap gap-2">
        <ActionButton
          Element="button"
          variant="secondary"
          className="flex-1 whitespace-nowrap"
          onClick={toSync(reopenSignIn, reportRejection)}
        >
          Open browser again
          <CustomIcon
            name="arrowShortRight"
            className="-rotate-45"
            aria-hidden="true"
          />
        </ActionButton>
        <ActionButton
          Element="button"
          variant="secondary"
          className="flex-1 whitespace-nowrap"
          onClick={toSync(copySignInLink, reportRejection)}
          data-testid="copy-sign-in-url-button"
        >
          <CustomIcon name="clipboard" aria-hidden="true" />
          Copy sign-in link
        </ActionButton>
      </div>
      {showManualLink && (
        <div className="flex flex-col gap-2">
          <p role="alert" className="flex items-start gap-2 text-sm">
            <SignInAlertIcon />
            Could not copy the link. Copy it manually below.
          </p>
          <input
            {...noAutofillInputProps}
            readOnly
            aria-label="Sign-in link"
            value={verificationUri}
            onFocus={(event) => event.currentTarget.select()}
            className="h-8 w-full rounded-md bg-2 px-2 text-sm text-default"
          />
        </div>
      )}
    </>
  )
}

function useMediaMatch(query: MediaQueryList | undefined) {
  const subscribe = useCallback(
    (notify: () => void) => {
      query?.addEventListener('change', notify)
      return () => query?.removeEventListener('change', notify)
    },
    [query]
  )
  return useSyncExternalStore(subscribe, () => query?.matches ?? false)
}

function IsogridTurntable() {
  const { settings } = useApp()
  const theme = settings.useSettings().app.theme.current
  const systemDark = useMediaMatch(darkModeMatcher)
  const dark = theme === Themes.System ? systemDark : theme === Themes.Dark
  const reducedMotion = useReducedMotion()
  const [wideViewport] = useState(() =>
    window.matchMedia?.('(min-width: 768px)')
  )
  const visible = useMediaMatch(wideViewport)
  if (!visible) return null

  return (
    <video
      key={String(dark) + String(reducedMotion)}
      autoPlay={!reducedMotion}
      loop
      muted
      playsInline
      aria-label="Rotating isogrid plate"
      className="aspect-[3/2] w-full max-w-[min(26.5rem,84vh)] rounded-[10px] border b-4 object-cover"
      width={1152}
      height={1056}
      src={`${isDesktop() ? '.' : ''}/isogrid-plate${dark ? '-dark' : ''}.mp4`}
    />
  )
}

export default SignIn

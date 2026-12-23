import {
  dialogs,
  buildDialogReturnUrl,
  PATHS,
  projectRoute,
} from '@src/lib/routePaths'
import { reportRejection } from '@src/lib/trap'
import { shellAddress } from '@src/lib/navigation/selection'
import { readLaunch } from '@src/lib/navigation/launch'
import type { ProjectAddress } from '@src/lib/projectSession/address'

import { useMemo, useLayoutEffect, useRef } from 'react'
import type { Entry } from '@src/lib/navigation/entry'
import { useNavigation } from '@src/lib/navigation/NavigationView'
import { authEntry, generateSignInUrl } from '@src/lib/auth/navigation'
import {
  ALLOW_MOBILE_QUERY_PARAM,
  ASK_TO_OPEN_QUERY_PARAM,
  SESSION_EXPIRED_SIGN_IN_ROUTE_STATE_KEY,
} from '@src/lib/constants'
import { isDesktop } from '@src/lib/isDesktop'
import { getDesktopHandoffUrl } from '@src/lib/navigation/desktop'

export function useAuthEntry() {
  const { entry, navigate } = useNavigation()
  return useMemo(() => {
    const auth = authEntry(entry, window.location.origin)
    return {
      ...auth,
      signInUrl: generateSignInUrl(auth.callback),
      finish: () => navigate(auth.returnTo, { replace: true }),
      signIn: (restart = false) => {
        const params = new URLSearchParams({ callbackUrl: auth.callback })
        if (auth.allowMobile) params.set(ALLOW_MOBILE_QUERY_PARAM, '')
        return navigate(PATHS.SIGN_IN + '?' + params.toString(), {
          replace: true,
          state: restart
            ? { [SESSION_EXPIRED_SIGN_IN_ROUTE_STATE_KEY]: true }
            : undefined,
        })
      },
    }
  }, [entry, navigate])
}

export function useDesktopHandoff() {
  const { entry, navigate } = useNavigation()
  const query = new URLSearchParams(entry.search)
  if (isDesktop() || !query.has(ASK_TO_OPEN_QUERY_PARAM)) return
  query.delete(ASK_TO_OPEN_QUERY_PARAM)
  return {
    desktopUrl: getDesktopHandoffUrl(entry),
    onContinue: () =>
      navigate(
        { ...entry, search: query.toString() },
        { replace: true, state: entry.state }
      ),
  }
}

export function useCloseTelemetry() {
  const { entry, navigate } = useNavigation()
  return () => {
    void Promise.resolve(
      navigate(
        buildDialogReturnUrl(entry.pathname, dialogs.telemetry, entry.search),
        { replace: true, state: entry.state }
      )
    ).catch(reportRejection)
  }
}

// Several Areas may mount for one visit. Only one of them can take a launch request.
const launches = new WeakMap<
  Entry,
  { request: ReturnType<typeof readLaunch>; consumed: boolean }
>()

/** Replacement retires consumed commands so Back cannot run an import a second time. */
export function useLaunchRequest() {
  const { entry, navigate } = useNavigation()
  const current = useRef<Entry | undefined>(undefined)
  useLayoutEffect(() => {
    current.current = entry
    return () => {
      current.current = undefined
    }
  }, [entry])
  return useMemo(() => {
    let launch = launches.get(entry)
    if (!launch) {
      launch = {
        request: readLaunch(entry.search, isDesktop()),
        consumed: false,
      }
      launches.set(entry, launch)
    }
    const { request } = launch
    if (!request) return
    const claim = () => {
      if (current.current !== entry || launch.consumed) return false
      launch.consumed = true
      return true
    }
    return {
      request,
      consume() {
        if (!claim()) return false
        void Promise.resolve(
          navigate(
            { ...entry, search: request.rest },
            { state: entry.state, replace: true }
          )
        ).catch(reportRejection)
        return true
      },
      open(address: ProjectAddress, resume = false) {
        if (!claim()) return
        void Promise.resolve(
          navigate(
            {
              pathname: projectRoute(address),
              search: resume ? entry.search : request.rest,
            },
            { replace: true }
          )
        ).catch(reportRejection)
      },
    }
  }, [entry, navigate])
}

export function useActiveDialog() {
  const {
    entry: { pathname, search },
  } = useNavigation()
  return shellAddress(pathname, search).dialog
}

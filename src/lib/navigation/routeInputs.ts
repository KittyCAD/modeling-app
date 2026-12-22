import { shellAddress } from '@src/lib/navigation/selection'
import { readLaunch } from '@src/lib/navigation/launch'
import type { ProjectAddress } from '@src/lib/projectSession/address'

import { useMemo, useLayoutEffect, useRef } from 'react'
// eslint-disable-next-line zds/no-react-router-hooks -- URL-state migration: translate the current router entry into typed feature inputs.
import { useLocation, useNavigate, type Location } from 'react-router-dom'
import { authEntry, generateSignInUrl } from '@src/lib/auth/navigation'
import {
  ALLOW_MOBILE_QUERY_PARAM,
  ASK_TO_OPEN_QUERY_PARAM,
  SESSION_EXPIRED_SIGN_IN_ROUTE_STATE_KEY,
} from '@src/lib/constants'
import { isDesktop } from '@src/lib/isDesktop'
import { getDesktopHandoffUrl } from '@src/lib/navigation/desktop'
import { buildDialogReturnUrl, PATHS, projectRoute } from '@src/lib/routePaths'

export function useAuthEntry() {
  const entry = useLocation()
  const navigate = useNavigate()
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
  const entry = useLocation()
  const navigate = useNavigate()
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
  const entry = useLocation()
  const navigate = useNavigate()
  return () => {
    void navigate(
      buildDialogReturnUrl(entry.pathname, PATHS.TELEMETRY, entry.search),
      { replace: true, state: entry.state }
    )
  }
}

// Several Areas may mount for one visit. Only one of them can take a launch request.
const launches = new WeakMap<
  Location,
  { request: ReturnType<typeof readLaunch>; consumed: boolean }
>()

/** Replacement retires consumed commands so Back cannot run an import a second time. */
export function useLaunchRequest() {
  const entry = useLocation()
  const navigate = useNavigate()
  const current = useRef<Location | undefined>(undefined)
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
        void navigate(
          { ...entry, search: request.rest },
          { state: entry.state, replace: true }
        )
        return true
      },
      open(address: ProjectAddress, resume = false) {
        if (!claim()) return
        void navigate(
          {
            pathname: projectRoute(address),
            search: resume ? entry.search : request.rest,
          },
          { replace: true }
        )
      },
    }
  }, [entry, navigate])
}

export function useActiveDialog() {
  const { pathname } = useLocation()
  return shellAddress(pathname).dialog
}

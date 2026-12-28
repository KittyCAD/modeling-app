import {
  dialogs,
  buildDialogReturnUrl,
  PATHS,
  projectRoute,
} from '@src/lib/navigation/paths'
import { reportRejection } from '@src/lib/trap'
import { shellAddress } from '@src/lib/navigation/selection'
import type { LaunchInstruction } from '@src/lib/navigation/registry/launch'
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
  const { entry, navigate, externalLink } = useNavigation()
  return useMemo(() => {
    const auth = authEntry(entry, window.location.origin)
    const link = externalLink(generateSignInUrl(auth.callback))
    return {
      ...auth,
      signInUrl: link.href,
      leaveForSignIn: () => {
        window.location.href = link.depart()
      },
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
  }, [entry, navigate, externalLink])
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

export function useLaunchRequest<T>(owner: LaunchInstruction<T>) {
  const { entry, navigate, launch } = useNavigation()
  const current = useRef<Entry | undefined>(undefined)
  useLayoutEffect(() => {
    current.current = entry
    return () => {
      current.current = undefined
    }
  }, [entry])
  return useMemo(() => {
    if (!launch || launch.owner !== owner) return
    const request = owner.decode(new URLSearchParams(launch.params))
    const claim = () => current.current === entry && launch.claim()
    return {
      request,
      consume(onCommit?: () => void) {
        if (!claim()) return false
        void Promise.resolve(
          navigate(
            { ...entry, search: launch.rest },
            { state: entry.state, replace: true, onCommit }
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
              search: resume ? entry.search : launch.rest,
            },
            { replace: true }
          )
        ).catch(reportRejection)
      },
    }
  }, [entry, navigate, launch, owner])
}

export function useActiveDialog() {
  const {
    entry: { pathname, search },
  } = useNavigation()
  return shellAddress(pathname, search).dialog
}

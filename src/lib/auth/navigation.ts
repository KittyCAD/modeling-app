import {
  ALLOW_MOBILE_QUERY_PARAM,
  IMMEDIATE_SIGN_IN_IF_NECESSARY_QUERY_PARAM,
  SESSION_EXPIRED_SIGN_IN_ROUTE_STATE_KEY,
  VERCEL_PLAYWRIGHT_TOKEN_QUERY_PARAM,
} from '@src/lib/constants'
import type { Address } from '@src/lib/navigation/desktop'
import { PATHS } from '@src/lib/navigation/paths'
import { withSiteBaseURL } from '@src/lib/withBaseURL'

export function generateSignInUrl(callbackUrl: string) {
  return withSiteBaseURL(
    `${PATHS.SIGN_IN}?callbackUrl=${encodeURIComponent(callbackUrl)}`
  )
}

/** Only a same-origin return address can survive an API override or sign-in redirect. */
export function authEntry(
  entry: Address & { state?: unknown },
  origin: string
) {
  const signingIn = entry.pathname === PATHS.SIGN_IN
  const query = new URLSearchParams(entry.search)
  const immediate = query.has(IMMEDIATE_SIGN_IN_IF_NECESSARY_QUERY_PARAM)
  const allowMobile = query.has(ALLOW_MOBILE_QUERY_PARAM)
  const callback = query.get('callbackUrl')
  const pending = signingIn && callback ? URL.parse(callback) : null
  const desktopReturn =
    signingIn &&
    origin === 'null' &&
    callback?.startsWith('/') &&
    !/^\/[\/\\]/.test(callback)
      ? callback
      : undefined
  query.delete('callbackUrl')
  query.delete(IMMEDIATE_SIGN_IN_IF_NECESSARY_QUERY_PARAM)
  query.delete(VERCEL_PLAYWRIGHT_TOKEN_QUERY_PARAM)
  const search = query.size ? '?' + query.toString() : ''
  const local =
    pending &&
    origin !== 'null' &&
    pending.origin === origin &&
    pending.protocol === URL.parse(origin)?.protocol &&
    !pending.username &&
    !pending.password &&
    !pending.pathname.startsWith('//') &&
    pending.pathname !== PATHS.SIGN_IN
  const destination =
    desktopReturn ??
    (local
      ? pending.pathname + pending.search + pending.hash
      : (signingIn ? PATHS.INDEX : entry.pathname) + search + entry.hash)
  const state = entry.state
  return {
    signingIn,
    immediate,
    allowMobile,
    callback: origin === 'null' ? destination : origin + destination,
    returnTo: destination,
    restartDeviceFlow:
      !!state &&
      typeof state === 'object' &&
      SESSION_EXPIRED_SIGN_IN_ROUTE_STATE_KEY in state &&
      state[SESSION_EXPIRED_SIGN_IN_ROUTE_STATE_KEY] === true,
  }
}

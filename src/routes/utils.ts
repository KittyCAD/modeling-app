import { IMMEDIATE_SIGN_IN_IF_NECESSARY_QUERY_PARAM } from '@src/lib/constants'
import { isDesktop } from '@src/lib/isDesktop'
import { PATHS, getRouterSearchFromRequestUrl } from '@src/lib/paths'
import { withSiteBaseURL } from '@src/lib/withBaseURL'

export {
  APP_VERSION,
  PACKAGE_NAME,
  IS_STAGING,
  IS_STAGING_OR_DEBUG,
  APP_DOWNLOAD_PATH,
  getAppVersion,
  getRefFromVersion,
  getReleaseUrl,
} from '@src/lib/appVersion'

export function generateSignInUrl(callbackUrl?: string) {
  const queryParamsNext =
    typeof window !== 'undefined'
      ? getRouterSearchFromRequestUrl(
          window.location.href,
          isDesktop()
        ).replace(IMMEDIATE_SIGN_IN_IF_NECESSARY_QUERY_PARAM, '')
      : ''
  const pendingCallback =
    typeof window !== 'undefined' && window.location.pathname === PATHS.SIGN_IN
      ? URL.parse(
          new URLSearchParams(window.location.search).get('callbackUrl') ?? ''
        )
      : null
  const localCallback =
    pendingCallback &&
    pendingCallback.origin === window.location.origin &&
    pendingCallback.protocol === window.location.protocol
      ? pendingCallback.href
      : undefined
  const finalURL =
    callbackUrl ??
    localCallback ??
    (typeof window !== 'undefined' &&
      (window.location.origin + encodeURIComponent(queryParamsNext)).replace(
        '?&',
        '?'
      ))

  return withSiteBaseURL(
    `${PATHS.SIGN_IN}?callbackUrl=${encodeURIComponent(finalURL)}`
  )
}

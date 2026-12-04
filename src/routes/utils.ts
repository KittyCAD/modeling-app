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
  const location = typeof window !== 'undefined' ? window.location : undefined
  const pendingCallback =
    location?.pathname === PATHS.SIGN_IN
      ? new URLSearchParams(location.search).get('callbackUrl')
      : null
  const localCallback =
    pendingCallback && URL.canParse(pendingCallback)
      ? new URL(pendingCallback)
      : undefined
  const sameOriginCallback =
    localCallback &&
    localCallback.origin === location?.origin &&
    localCallback.protocol === location.protocol
      ? localCallback.href
      : undefined
  const queryParamsNext = location
    ? getRouterSearchFromRequestUrl(location.href, isDesktop()).replace(
        IMMEDIATE_SIGN_IN_IF_NECESSARY_QUERY_PARAM,
        ''
      )
    : ''
  const finalURL =
    callbackUrl ??
    sameOriginCallback ??
    (location
      ? (location.origin + encodeURIComponent(queryParamsNext)).replace(
          '?&',
          '?'
        )
      : false)

  return withSiteBaseURL(
    `${PATHS.SIGN_IN}?callbackUrl=${encodeURIComponent(finalURL)}`
  )
}

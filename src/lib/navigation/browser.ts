import { VERCEL_PLAYWRIGHT_TOKEN_QUERY_PARAM } from '@src/lib/constants'
import { entryAddress } from '@src/lib/navigation/desktop'

/** The staging test credential is an input to auth initialization only. */
export function startupTestToken() {
  if (typeof window === 'undefined' || !window.location) return
  return new URLSearchParams(window.location.search).get(
    VERCEL_PLAYWRIGHT_TOKEN_QUERY_PARAM
  )
}

/** Diagnostics can run before the app registry exists. Never include a test credential. */
export function diagnosticRoute() {
  if (typeof window === 'undefined') return
  const { pathname, search, hash } = entryAddress(
    window.location,
    Boolean(window.electron)
  )
  const params = new URLSearchParams(search)
  params.delete(VERCEL_PLAYWRIGHT_TOKEN_QUERY_PARAM)
  return pathname + (params.size ? '?' + params.toString() : '') + hash
}

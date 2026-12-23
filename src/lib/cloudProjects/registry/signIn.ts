import type { App } from '@src/lib/app'
import { readBrowserApiSubdomain } from '@src/env'
import { authService } from '@src/lib/auth/registry/contract'
import { isDesktop } from '@src/lib/isDesktop'
import { generateSignInUrl } from '@src/lib/auth/navigation'
import { PATHS } from '@src/lib/navigation/paths'
import { waitFor } from 'xstate'

export async function cloudProjectSignIn(
  app: Pick<App, 'registry'>,
  url: URL,
  signal: AbortSignal
) {
  const auth = app.registry.optional(authService)
  if (!auth) return
  const state = await waitFor(
    auth.actor,
    (snapshot) => !snapshot.matches('checkIfLoggedIn'),
    { signal }
  )
  signal.throwIfAborted()
  if (isDesktop() || !state.matches('loggedOut')) return
  if (readBrowserApiSubdomain()) {
    const search = new URLSearchParams({ callbackUrl: url.href })
    return PATHS.SIGN_IN + '?' + search.toString()
  }
  return generateSignInUrl(url.href)
}

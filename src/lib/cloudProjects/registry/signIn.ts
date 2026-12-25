import type { App } from '@src/lib/app'
import { readBrowserApiSubdomain } from '@src/env'
import { waitForAuth } from '@src/lib/auth/registry/ready'
import { isDesktop } from '@src/lib/isDesktop'
import { generateSignInUrl } from '@src/lib/auth/navigation'
import { PATHS } from '@src/lib/navigation/paths'

export async function cloudProjectSignIn(
  app: Pick<App, 'registry'>,
  url: URL,
  signal: AbortSignal
) {
  const state = await waitForAuth(app.registry, signal)
  signal.throwIfAborted()
  if (isDesktop() || !state?.matches('loggedOut')) return
  if (readBrowserApiSubdomain()) {
    const search = new URLSearchParams({ callbackUrl: url.href })
    return PATHS.SIGN_IN + '?' + search.toString()
  }
  return generateSignInUrl(url.href)
}

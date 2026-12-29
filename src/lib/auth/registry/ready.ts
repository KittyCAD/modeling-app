import { authService } from '@src/lib/auth/registry/contract'
import type { Registry } from 'plankton'
import { waitFor } from 'xstate'

/** A scope may open before the initial authentication check settles. */
export async function waitForAuth(registry: Registry, signal: AbortSignal) {
  const auth = registry.optional(authService)
  if (!auth) return
  return waitFor(auth.actor, (state) => !state.matches('checkIfLoggedIn'), {
    signal,
  })
}

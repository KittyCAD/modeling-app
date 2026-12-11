import { computed, signal } from '@preact/signals-core'
import type { AuthService, AuthState, IdentitySession } from './contract.ts'

export function createAuthService(): AuthService {
  const state = signal<AuthState>({ status: 'signed-out' })
  let pending: AbortController | undefined
  let session: IdentitySession | undefined

  function cancel() {
    if (!pending) return
    pending.abort()
    pending = undefined
    state.value = { status: 'signed-out' }
  }

  return {
    state: computed(() => state.value),
    async signIn(provider) {
      if (session || pending) return
      const attempt = new AbortController()
      pending = attempt
      state.value = { status: 'starting', providerLabel: provider.label }
      try {
        const challenge = await provider.begin(attempt.signal)
        if (pending !== attempt) return
        state.value = { status: 'waiting', providerLabel: provider.label, code: challenge.code, verificationUrl: challenge.verificationUrl }
        const next = await challenge.complete(attempt.signal)
        if (pending !== attempt) {
          await next.revoke().catch(() => {})
          return
        }
        pending = undefined
        session = next
        state.value = { status: 'signed-in', identity: next.identity }
      } catch (error) {
        if (pending !== attempt) return
        pending = undefined
        state.value = { status: 'signed-out', error: error instanceof Error ? error.message : String(error) }
      }
    },
    cancel,
    async signOut() {
      cancel()
      const previous = session
      session = undefined
      state.value = { status: 'signed-out' }
      await previous?.revoke()
    },
  }
}

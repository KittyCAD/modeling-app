import { computed, signal } from '@preact/signals-core'
import type { AuthService, AuthState, IdentitySession } from './contract.ts'

export function createAuthService(): AuthService {
  const state = signal<AuthState>({ status: 'signed-out' })
  let pending: AbortController | undefined
  let session: IdentitySession | undefined
  let access: AbortController | undefined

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
        access = new AbortController()
        state.value = { status: 'signed-in', identity: next.identity }
      } catch (error) {
        if (pending !== attempt) return
        pending = undefined
        state.value = { status: 'signed-out', error: error instanceof Error ? error.message : String(error) }
      }
    },
    cancel,
    async request(provider, path, signal) {
      if (session?.identity.provider !== provider || !session.request || !access) {
        throw new Error('Sign in with Zoo to browse your cloud libraries.')
      }
      return session.request(path, AbortSignal.any([signal, access.signal]))
    },
    openModeling(version, signal) {
      if (session?.identity.provider !== 'zoo' || !session.openModeling || !access) {
        throw new Error('Sign in with Zoo to run KCL.')
      }
      return session.openModeling(version, AbortSignal.any([signal, access.signal]))
    },
    openConversation(id, signal) {
      if (session?.identity.provider !== 'zoo' || !session.openConversation || !access) {
        throw new Error('Sign in with Zoo to read a conversation.')
      }
      return session.openConversation(id, AbortSignal.any([signal, access.signal]))
    },
    async signOut() {
      cancel()
      const previous = session
      session = undefined
      access?.abort()
      access = undefined
      state.value = { status: 'signed-out' }
      await previous?.revoke()
    },
  }
}

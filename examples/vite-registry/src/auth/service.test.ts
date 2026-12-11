import { deepEqual, equal, rejects } from 'node:assert/strict'
import { test } from 'node:test'
import type { IdentityProvider, IdentitySession } from './contract.ts'
import { createAuthService } from './service.ts'

test('a provider’s verified identity is published and sign-out revokes the session', async () => {
  const auth = createAuthService()
  const identity = { id: 'account', provider: 'test', name: 'Zoo Tester' }
  let revoked = false
  const provider: IdentityProvider = {
    id: 'test', label: 'Test',
    begin: async () => ({
      code: 'TEST', verificationUrl: 'https://zoo.dev/',
      complete: async () => ({ identity, revoke: async () => { revoked = true } }),
    }),
  }
  await auth.signIn(provider)
  deepEqual(auth.state.value, { status: 'signed-in', identity })
  await auth.signOut()
  deepEqual(auth.state.value, { status: 'signed-out' })
  equal(revoked, true)
})

test('cancelled authorization cannot publish a late identity', async () => {
  const auth = createAuthService()
  let resolve!: (session: IdentitySession) => void
  const promise = new Promise<IdentitySession>((finish) => { resolve = finish })
  let revoked = false
  const attempt = auth.signIn({
    id: 'test', label: 'Test',
    begin: async () => ({
      code: 'TEST', verificationUrl: 'https://zoo.dev/', complete: () => promise,
    }),
  })
  await Promise.resolve()
  equal(auth.state.value.status, 'waiting')
  auth.cancel()
  resolve({
    identity: { provider: 'test', id: 'late', name: 'Late account' },
    revoke: async () => { revoked = true },
  })
  await attempt
  deepEqual(auth.state.value, { status: 'signed-out' })
  equal(revoked, true)
})

test('signing out aborts authenticated requests and prevents further access', async () => {
  const auth = createAuthService()
  await auth.signIn({
    id: 'zoo', label: 'Zoo',
    begin: async () => ({
      code: 'TEST', verificationUrl: 'https://zoo.dev/',
      complete: async () => ({
        identity: { provider: 'zoo', id: 'account', name: 'Zoo Tester' },
        revoke: async () => {},
        request: (_path, signal) => new Promise((_resolve, reject) => {
          signal.addEventListener('abort', () => reject(signal.reason), { once: true })
        }),
      }),
    }),
  })
  const caller = new AbortController()
  const cancelled = rejects(auth.request('zoo', '/user/project-libraries', caller.signal), { name: 'AbortError' })
  await auth.signOut()
  await cancelled
  equal(caller.signal.aborted, false)
  await rejects(auth.request('zoo', '/user/project-libraries', caller.signal), /Sign in with Zoo/)
})

import { vi } from 'vitest'

// Each integration harness creates its own app and billing actor. Sharing a
// real CI token must not turn every app startup into a Stripe reconciliation.
vi.mock(import('@kittycad/ui-components'), async (importOriginal) => ({
  ...(await importOriginal()),
  getBillingInfo: async () => ({
    balance: 100,
    allowance: 100,
    hasSubscription: true,
  }),
}))

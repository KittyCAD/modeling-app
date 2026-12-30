import {
  BILLING_CONTEXT_DEFAULTS,
  BillingState,
  BillingTransition,
  billingMachine,
} from '@src/lib/billing/machine'
import { expect, it, vi } from 'vitest'
import { createActor, waitFor } from 'xstate'

it('starts independent integration app billing actors without live API traffic', async () => {
  const network = vi.fn(() =>
    Promise.reject(new Error('unexpected network request'))
  )
  vi.stubGlobal('fetch', network)
  const actors = Array.from({ length: 3 }, () =>
    createActor(billingMachine, { input: BILLING_CONTEXT_DEFAULTS }).start()
  )
  try {
    for (const actor of actors) {
      actor.send({ type: BillingTransition.Update, apiToken: 'fixture' })
    }
    for (const actor of actors) {
      const state = await waitFor(actor, (snapshot) =>
        snapshot.matches(BillingState.Waiting)
      )
      expect(network).not.toHaveBeenCalled()
      expect(state.context.error).toBeUndefined()
      expect(state.context.balance).toBeGreaterThan(0)
    }
  } finally {
    for (const actor of actors) {
      actor.stop()
    }
    vi.unstubAllGlobals()
  }
})

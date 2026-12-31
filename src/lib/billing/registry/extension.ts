import { observations as authInputs } from '@src/lib/auth/registry/contract'
import { computed, effect, untracked, signal } from '@preact/signals-core'
import {
  BILLING_CONTEXT_DEFAULTS,
  billingMachine,
  BillingTransition,
} from '@src/lib/billing/machine'
import {
  type BillingRegistryService,
  billingService,
  billableUsage,
} from '@src/lib/billing/registry/contract'
import { withAPIBaseURL } from '@src/lib/withBaseURL'
import { useSelector } from '@xstate/react'
import { factory as defineFactory, provide, type Factory } from 'plankton'
import { observe } from '@src/registry/inputs'
import { createActor } from 'xstate'
export const billingExtension = defineFactory({
  key: 'billing-extension',
  dependencies: { auth: authInputs, usage: observe(billableUsage) },
  create: ({ auth, usage }) => {
    const token = computed(() => auth.authService.current.value?.token.value)
    const user = computed(() => auth.authService.current.value?.user?.value?.id)
    const organization = computed(
      () => auth.authService.current.value?.organization?.current.value?.id
    )
    const actor = createActor(billingMachine, {
      input: {
        ...BILLING_CONTEXT_DEFAULTS,
        urlUserService: () => withAPIBaseURL(''),
      },
    }).start()
    const state = signal(actor.getSnapshot())
    const context = signal(actor.getSnapshot().context)
    const subscription = actor.subscribe((snapshot) => {
      state.value = snapshot
      context.value = snapshot.context
    })

    const serviceImpl: BillingRegistryService = {
      actor,
      send(event) {
        if (
          event.type === BillingTransition.Update &&
          event.apiToken !== token.peek()
        )
          return
        actor.send(event)
      },
      state,
      context,
      useContext: () => useSelector(actor, ({ context }) => context),
    }

    return {
      items: [provide(billingService, serviceImpl)],
      start: () =>
        effect(() => {
          const apiToken = token.value
          // A profile edit retains the balance. Account or organization changes
          // invalidate it even if the provider has kept the same credentials.
          void user.value
          void organization.value
          untracked(() => {
            actor.send({ type: BillingTransition.Reset })
            if (apiToken)
              actor.send({ type: BillingTransition.Update, apiToken })
          })
          let running = false
          return effect(() => {
            const active = usage.value
            if (active === running) return
            running = active
            untracked(() => {
              if (active) actor.send({ type: BillingTransition.UsageStarted })
              else {
                actor.send({ type: BillingTransition.UsageEnded })
                if (apiToken)
                  actor.send({ type: BillingTransition.Update, apiToken })
              }
            })
          })
        }),
      dispose: () => {
        subscription.unsubscribe()
        actor.stop()
      },
    }
  },
}) satisfies Factory
export default [billingExtension]

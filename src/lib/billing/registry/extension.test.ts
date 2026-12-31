import { BillingState, BillingTransition } from '@src/lib/billing/machine'
import billingRegistryItem from '@src/lib/billing/registry'
import {
  billingService,
  billableUsage,
} from '@src/lib/billing/registry/contract'
import { signal } from '@preact/signals-core'
import { Registry, contribute } from 'plankton'
import { afterEach, describe, expect, it, vi } from 'vitest'

describe('billing extension', () => {
  let registry: Registry | undefined
  afterEach(async () => {
    await registry?.dispose()
    registry = undefined
  })
  it('measures overlapping contributions as one interval', async () => {
    registry = new Registry()
    const a = signal(false),
      b = signal(false)
    await registry.configure([
      billingRegistryItem,
      contribute(billableUsage, () => a.value),
      contribute(billableUsage, () => b.value),
    ])
    const billing = registry.required(billingService)
    a.value = true
    const since = billing.context.value.usageStartedAt
    expect(since).toBeInstanceOf(Date)
    b.value = true
    a.value = false
    expect(billing.context.value.usageStartedAt).toBe(since)
    b.value = false
    expect(billing.context.value.usageStartedAt).toBeUndefined()
  })
  it('provides billing actor state and context through the registry', async () => {
    registry = new Registry()
    await registry.configure([billingRegistryItem])
    const billing = registry.required(billingService)
    expect(billing.state.value.matches(BillingState.Waiting)).toBe(true)
    expect(billing.context.value.usageStartedAt).toBeUndefined()

    const send = vi.spyOn(billing.actor, 'send')
    billing.send({ type: BillingTransition.UsageStarted })

    expect(send).toHaveBeenCalledWith({
      type: BillingTransition.UsageStarted,
    })
    expect(billing.context.value.usageStartedAt).toBeInstanceOf(Date)
  })
})

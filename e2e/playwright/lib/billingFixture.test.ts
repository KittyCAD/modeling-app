import { configureBillingFixture } from '@e2e/playwright/lib/billingFixture'
import type { BrowserContext } from '@playwright/test'
import { expect, it, vi } from 'vitest'

it('isolates billing reads and removes only its own handler for a live test in the same context', async () => {
  const context = {
    route: vi.fn<BrowserContext['route']>(),
    unroute: vi.fn<BrowserContext['unroute']>(),
  }
  await configureBillingFixture(context, true)
  const [pattern, handler] = context.route.mock.calls[0]
  expect(pattern).toBeInstanceOf(RegExp)
  if (!(pattern instanceof RegExp)) {
    throw new Error('expected a billing URL pattern')
  }
  expect(
    'https://api.example/user/payment/balance?include_total_due=true'
  ).toMatch(pattern)
  expect('https://api.example/user/payment/subscriptions').toMatch(pattern)
  expect('https://api.example/user/payment/methods').not.toMatch(pattern)

  context.unroute.mockClear()
  await configureBillingFixture(context, false)
  expect(context.unroute).toHaveBeenCalledExactlyOnceWith(pattern, handler)
  expect(context.route).toHaveBeenCalledTimes(1)
})

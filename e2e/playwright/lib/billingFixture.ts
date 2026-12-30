import type { BrowserContext, Route } from '@playwright/test'

const billingReads = /\/user\/payment\/(balance|subscriptions)(?:\?.*)?$/

async function fixtureBilling(route: Route) {
  const request = route.request()
  if (request.method() !== 'GET') {
    return route.fallback()
  }
  if (new URL(request.url()).pathname.endsWith('/balance')) {
    return route.fulfill({
      json: {
        monthly_api_credits_remaining_monetary_value: 100,
        stable_api_credits_remaining_monetary_value: 0,
        total_due: 0,
        amount_due_after_credits: 0,
      },
    })
  }
  return route.fulfill({
    json: {
      modeling_app: {
        name: 'plus',
        price: { type: 'flat', price: 20, interval: 'month' },
        pay_as_you_go_api_credit_price: 1 / 60,
        monthly_pay_as_you_go_api_credits_monetary_value: 100,
      },
    },
  })
}

export async function configureBillingFixture(
  context: Pick<BrowserContext, 'route' | 'unroute'>,
  mockApiRoutes: boolean
) {
  // Electron reuses its context. Leave other tests' route handlers alone.
  await context.unroute(billingReads, fixtureBilling)
  if (mockApiRoutes) {
    await context.route(billingReads, fixtureBilling)
  }
}

import { expect, test } from '@e2e/playwright/base-test'
import { setup } from '@e2e/playwright/lib/appSetup'
import { mockCloudStorage } from '@e2e/playwright/lib/cloudStorageFixture'
import { PROJECT_SHELL_FEATURE } from '@src/lib/projectSession/next/feature'

test(
  'Manage Zoo account opens movable Account and Billing areas and preserves the Home tab',
  { tag: ['@web'] },
  async ({ context, page }, info) => {
    await mockCloudStorage(context)
    await setup(context, page, info, [PROJECT_SHELL_FEATURE])
    const responses: Record<string, unknown> = {
      '/user/oauth2/providers': ['github'],
      '/user/email-marketing-consent': {
        status: 'confirmed',
        is_subscribed: true,
      },
      '/user/payment/subscriptions': {
        modeling_app: {
          name: 'plus',
          price: { type: 'flat', price: 20, interval: 'month' },
        },
      },
      '/user/payment/balance': {
        monthly_api_credits_remaining_monetary_value: 11,
        stable_api_credits_remaining_monetary_value: 5.25,
        total_due: 3.5,
      },
      '/user/payment/methods': {
        items: [
          {
            id: 'card',
            card: {
              brand: 'visa',
              last4: '4321',
              exp_month: 6,
              exp_year: 2032,
            },
          },
        ],
        default_payment_method_id: 'card',
      },
      '/user/payment/invoices': {
        items: [
          {
            number: 'INV-0132',
            created_at: '2026-06-10',
            total: 20,
            currency: 'usd',
            status: 'paid',
          },
        ],
      },
      '/user/factory/invoices': { items: [] },
    }
    await page.route(
      (url) => Object.hasOwn(responses, url.pathname),
      (route) =>
        route.fulfill({
          json: responses[new URL(route.request().url()).pathname],
        })
    )
    await page.goto('/home')
    await page.getByTestId('user-sidebar-toggle').click()
    await page.getByRole('button', { name: 'Manage Zoo account' }).click()
    await expect(page).toHaveURL(/\/home\?workspace=account/)
    await expect(
      page.getByRole('button', { name: 'Edit details' })
    ).toBeVisible()
    await expect(page.getByText('$16.25')).toBeVisible()
    await expect(page.getByText('INV-0132')).toBeVisible()
    await page.reload()
    await expect(page.getByText(/4321/)).toBeVisible()
    await page.getByRole('button', { name: 'Show workspaces' }).click()
    await page.getByRole('option', { name: 'Home', exact: true }).click()
    await expect(
      page.getByRole('textbox', { name: 'Ask Zookeeper' })
    ).toBeVisible()
  }
)

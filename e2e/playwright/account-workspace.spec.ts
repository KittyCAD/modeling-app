import { expect, test } from '@e2e/playwright/base-test'
import { setup, waitForAuthentication } from '@e2e/playwright/lib/appSetup'
import { mockCloudStorage } from '@e2e/playwright/lib/cloudStorageFixture'

test.beforeEach(async ({ context, page }, info) => {
  await mockCloudStorage(context)
  // Keep the personal billing fixture independent of the dev account's org role.
  await context.route('**/user/org', (route) =>
    route.fulfill({ status: 404, json: { message: 'No organization' } })
  )
  for (const endpoint of [
    '**/user/project-libraries**',
    '**/ml/conversations?**',
  ]) {
    await context.route(endpoint, (route) =>
      route.fulfill({ json: { items: [], next_page: null } })
    )
  }
  await page.routeWebSocket('**/ws/ml/copilot**', () => {})
  await setup(context, page, info, [], { reload: false })
})

test(
  'Manage Zoo account opens movable Account and Billing areas and preserves the Home tab',
  { tag: ['@web', '@zookeeper'] },
  async ({ page }) => {
    const responses: Record<string, unknown> = {
      '/user/oauth2/providers': ['github'],
      '/user/billing/bundles': { prepaid: false, offers: [], purchases: [] },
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
      /\/user\/(oauth2\/providers|email-marketing-consent|billing\/bundles|payment\/(subscriptions|balance|methods|invoices)|factory\/invoices)(\?|$)/,
      (route) =>
        route.fulfill({
          json: responses[new URL(route.request().url()).pathname],
        })
    )
    await page.goto('/home')
    await waitForAuthentication(page)
    await page.getByTestId('user-sidebar-toggle').click()
    await page.getByRole('button', { name: 'Manage Zoo account' }).click()
    await expect(page).toHaveURL(/\/home\?workspace=account/)
    await page.getByRole('button', { name: 'Edit details' }).waitFor()
    await expect(page.getByText('$16.25')).toBeVisible()
    await expect(
      page.getByRole('switch', { name: 'Pay-as-you-go usage' })
    ).toBeVisible()
    await expect(page.getByText('INV-0132')).toBeVisible()
    const tabs = page.getByRole('navigation', { name: 'Workspace tabs' })
    await expect(
      tabs.getByRole('link', { name: 'Home', exact: true })
    ).toBeVisible()
    await expect(
      tabs.getByRole('link', { name: 'Account', exact: true })
    ).toHaveCount(1)
    await tabs.getByRole('link', { name: 'Home', exact: true }).click()
    for (const [shortcut, pane] of [
      ['Billing', 'Billing'],
      ['Account Settings', 'Account'],
    ]) {
      await page.getByRole('button', { name: shortcut, exact: true }).click()
      await expect(
        page.getByRole('region', { name: pane, exact: true })
      ).toBeFocused()
      await expect(
        tabs.getByRole('link', { name: 'Account', exact: true })
      ).toHaveCount(1)
      await tabs.getByRole('link', { name: 'Home', exact: true }).click()
    }
    await page.getByTestId('user-sidebar-toggle').click()
    await page.getByRole('button', { name: 'Manage Zoo account' }).click()
    await expect(
      tabs.getByRole('link', { name: 'Account', exact: true })
    ).toHaveCount(1)
    await page.getByRole('button', { name: 'Edit details' }).click()
    const firstName = page.getByLabel('First name', { exact: true })
    await firstName.fill('Test profile')
    await page.setViewportSize({ width: 760, height: 580 })
    await expect(firstName).toHaveValue('Test profile')
    for (const title of ['Account', 'Billing']) {
      const area = page.getByRole('region', { name: title, exact: true })
      await expect(area).toBeVisible()
      expect(
        await area.evaluate((el) => el.scrollWidth <= el.clientWidth)
      ).toBe(true)
    }
    await page
      .getByRole('region', { name: 'Billing', exact: true })
      .getByRole('combobox', { name: 'Area type' })
      .fill('Account')
    await page.getByRole('option', { name: 'Account', exact: true }).click()
    await expect(
      page.getByRole('region', { name: 'Account', exact: true })
    ).toHaveCount(2)
    await expect(
      page.getByRole('button', { name: 'Edit details' })
    ).toBeVisible()
    await expect(firstName).toHaveValue('Test profile')
    await page
      .getByRole('region', { name: 'Account', exact: true })
      .last()
      .getByRole('combobox', { name: 'Area type' })
      .fill('Billing')
    await page.getByRole('option', { name: 'Billing', exact: true }).click()
    await page.getByRole('button', { name: 'Cancel', exact: true }).click()
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.reload()
    await page.getByRole('button', { name: 'Edit details' }).waitFor()
    await expect(page.getByText(/4321/)).toBeVisible()
    await page.getByRole('combobox', { name: 'Workspace', exact: true }).click()
    await page.getByRole('option', { name: 'Home', exact: true }).click()
    await expect(
      page.getByRole('textbox', { name: 'Ask Zookeeper' })
    ).toBeVisible()
  }
)

test(
  'Home, Interface shortcuts and Composer share one Interface tab',
  { tag: ['@web', '@zookeeper'] },
  async ({ page }) => {
    await page.route(/\/user\/(api-tokens|api-calls)(\?|$)/, (route) =>
      route.fulfill({ json: { items: [] } })
    )
    await page.goto('/home')
    await waitForAuthentication(page)
    const tabs = page.getByRole('navigation', { name: 'Workspace tabs' })
    const home = tabs.getByRole('link', { name: 'Home', exact: true })
    const workspace = tabs.getByRole('link', { name: 'Interface', exact: true })
    const prompt = page.getByRole('textbox', { name: 'Ask Zookeeper' })
    const openInterface = page.getByRole('button', {
      name: 'Interface Workspace',
    })
    await openInterface.click()
    const picker = page
      .getByRole('region', { name: 'API reference', exact: true })
      .getByRole('combobox', { name: 'Area type' })
    await picker.fill('Interface')
    await picker.press('Enter')
    for (const [shortcut, query, guide] of [
      ['Terminal (CLI)', 'CLI', 'Zoo CLI'],
      ['Editor Setup (LSP)', 'LSP', 'KCL in VS Code'],
      ['AI Assistant (MCP)', 'MCP', 'Zoo MCP'],
    ]) {
      await page.getByRole('button', { name: shortcut, exact: true }).click()
      const heading = page.getByRole('heading', { name: guide, exact: true })
      await expect(heading).toBeVisible()
      await page.getByRole('button', { name: 'Collapse Integrations' }).click()
      await home.click()
      await prompt.fill(query)
      await page
        .getByRole('listbox', { name: 'Command completions' })
        .getByRole('option', { name: new RegExp(query) })
        .click()
      await expect(heading).toBeVisible()
      await expect(workspace).toHaveCount(1)
      await home.click()
      await expect(prompt).toHaveValue('')
      await openInterface.click()
    }
    await home.click()
    await page.getByRole('button', { name: 'Create an API Token' }).click()
    const label = page.getByRole('textbox', { name: 'Token label' })
    await expect(label).toBeFocused()
    await home.click()
    await openInterface.click()
    await page.getByRole('button', { name: 'Manage API Tokens' }).click()
    await expect(
      page.getByRole('button', { name: 'Get API Token' })
    ).toBeVisible()
    await expect(label).toBeHidden()
    await expect(workspace).toHaveCount(1)
  }
)

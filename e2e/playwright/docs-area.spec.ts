import { expect, test } from '@e2e/playwright/base-test'
import { setup } from '@e2e/playwright/lib/appSetup'
import { mockCloudStorage } from '@e2e/playwright/lib/cloudStorageFixture'
import { PROJECT_SHELL_FEATURE } from '@src/lib/projectSession/next/feature'

test(
  'Docs keeps the reader and search independent in two differently sized areas',
  { tag: ['@web'] },
  async ({ page, context }, info) => {
    await mockCloudStorage(context)
    await setup(context, page, info, [PROJECT_SHELL_FEATURE], { reload: false })
    await page.routeWebSocket('**/ws/ml/copilot**', () => {})
    await page.route('**/user/payment/**', (route) =>
      route.fulfill({
        json: {
          items: [],
          modeling_app: {
            name: 'free',
            price: { type: 'flat', price: 0, interval: 'month' },
          },
        },
      })
    )
    await page.route('**/user/factory/invoices**', (route) =>
      route.fulfill({ json: { items: [] } })
    )
    await page.goto('/home?workspace=account')
    for (const name of ['Account', 'Billing']) {
      const picker = page
        .getByRole('region', { name, exact: true })
        .getByRole('combobox', { name: 'Area type' })
      await picker.fill('Docs')
      await picker.press('Enter')
      await expect(page.getByRole('region', { name, exact: true })).toHaveCount(
        0
      )
    }
    const areas = page.getByRole('region', { name: 'Docs', exact: true })
    await expect(areas).toHaveCount(2)
    const reader = areas.first()
    const search = areas.last().getByRole('searchbox')
    await reader.getByRole('button', { name: /Getting Started/ }).click()
    await expect(
      reader.getByRole('heading', { name: /^getting started$/i })
    ).toBeVisible()
    await search.fill('extrude solid')
    await expect(
      areas.last().getByRole('button', { name: 'Extrude Solid', exact: true })
    ).toBeVisible()
    await page.setViewportSize({ width: 720, height: 440 })
    await expect(search).toBeFocused()
    await expect(search).toHaveValue('extrude solid')
    await search.press('Enter')
    await expect(
      areas.last().getByRole('article', { name: 'Extrude Solid' })
    ).toBeVisible()
    await expect(
      reader.getByRole('article', { name: 'Getting Started' })
    ).toBeVisible()
    await areas
      .last()
      .getByRole('button', { name: 'Back', exact: true })
      .click()
    await expect(search).toHaveValue('extrude solid')
    await reader.getByRole('button', { name: 'Collapse Docs' }).click()
    await page.getByRole('button', { name: 'Expand Docs' }).click()
    await expect(
      reader.getByRole('article', { name: 'Getting Started' })
    ).toBeVisible()
  }
)

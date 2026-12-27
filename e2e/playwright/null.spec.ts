import { homeWorkspace } from '@e2e/playwright/lib/appSetup'
import { expect, test } from '@e2e/playwright/zoo-test'

test.describe('Open the application', { tag: '@desktop' }, () => {
  test('show the Home workspace', async ({ page }) => {
    await expect(homeWorkspace(page)).toBeVisible()
  })
})

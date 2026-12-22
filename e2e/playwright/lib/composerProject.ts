import type { Page } from '@playwright/test'

export async function openComposerProjectPicker(page: Page) {
  await page
    .locator('[data-zookeeper-prompt]')
    .getByRole('button', { name: 'Add attachment' })
    .click()
  await page.getByRole('menuitem', { name: 'Choose project…' }).click()
}

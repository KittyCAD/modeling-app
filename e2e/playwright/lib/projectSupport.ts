import type { Page } from '@playwright/test'
import { expect, test } from '@playwright/test'

export async function selectProjectAction(
  page: Page,
  name: 'Export 3D model' | 'Add file to project'
) {
  await page.getByTestId('app-header-project-name').click({ button: 'right' })
  const action = page
    .getByTestId('project-tab-menu')
    .getByRole('button', { name })
  await expect(action).toBeEnabled()
  await action.click()
}

export async function createProject({
  name,
  page,
  returnHome = false,
}: {
  name: string
  page: Page
  returnHome?: boolean
}) {
  await test.step(`Create project and navigate to it`, async () => {
    await page
      .getByRole('button', { name: /^Create (?:CAD )?project$/i })
      .click()
    await page.getByTestId('cmd-bar-arg-value').fill(name)
    await page.getByRole('button', { name: 'Continue' }).click()
    await expect(page.getByTestId('stream')).toBeVisible({ timeout: 10_000 })

    if (returnHome) {
      await page.waitForURL(/\/(?:local|project)\//, {
        waitUntil: 'domcontentloaded',
      })
      await page.getByTestId('app-logo').click()
    }
  })
}

export async function goToHomePageFromModeling(page: Page) {
  await page.getByTestId('app-logo').click()
  await expect(
    page.getByRole('heading', { name: 'Project Libraries' })
  ).toBeVisible()
}

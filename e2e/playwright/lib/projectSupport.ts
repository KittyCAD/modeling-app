import type { Page } from '@playwright/test'
import { expect, test } from '@playwright/test'

export function createProjectButton(page: Page) {
  return page.getByRole('button', { name: /^Create (?:CAD )?project$/i })
}

export async function selectProjectAction(
  page: Page,
  name: 'Export 3D model' | 'Add file to project' | 'Project settings'
) {
  await page.getByTestId('app-header-project-name').click({ button: 'right' })
  const action = page
    .getByTestId('project-tab-menu')
    .getByRole('button', { name })
  await expect(action).toBeEnabled()
  await action.click()
  if (name === 'Add file to project')
    await expect(page.locator('#option-input')).toBeFocused()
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
    await createProjectButton(page).click()
    await page.getByTestId('cmd-bar-arg-value').fill(name)
    await page.getByRole('button', { name: 'Continue' }).click()
    await expect(page.getByTestId('stream')).toBeVisible({ timeout: 10_000 })

    if (returnHome) {
      await page.waitForURL(/\/(?:local|project)\//, {
        waitUntil: 'domcontentloaded',
      })
      await goToHomePageFromModeling(page)
    }
  })
}

export async function goToHomePageFromModeling(page: Page) {
  await page.getByTestId('app-logo').click()
  await openLibraryOverview(page)
}

export async function openLibraryOverview(page: Page) {
  await page
    .getByRole('button', { name: 'Filter libraries', exact: true })
    .click()
  await page
    .getByRole('button', { name: 'Manage Libraries...', exact: true })
    .click()
  await expect(
    page.getByRole('heading', { name: 'Project Libraries' })
  ).toBeVisible()
}

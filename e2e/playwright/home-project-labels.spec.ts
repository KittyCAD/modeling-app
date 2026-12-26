import { expect, test } from '@e2e/playwright/base-test'
import { setup } from '@e2e/playwright/lib/appSetup'
import { mockCloudStorage } from '@e2e/playwright/lib/cloudStorageFixture'

test(
  'Home distinguishes matching cloud titles without changing the rename field',
  { tag: ['@web'] },
  async ({ page, context }, info) => {
    const { project, projects } = await mockCloudStorage(context)
    const copy = { ...project, id: '12902000-0000-4000-8000-000000000092' }
    projects.push(copy)
    await page.routeWebSocket('**/ws/ml/copilot**', () => {})
    await setup(context, page, info, [], { reload: false })
    await page.goto('/home')
    const list = page.getByRole('region', { name: 'Projects', exact: true })
    await expect(list.getByRole('button', { name: project.title })).toHaveCount(
      2,
      { timeout: 20_000 }
    )
    for (const item of [project, copy]) {
      const label = `${item.id.slice(-8)} · ${item.title}`
      const row = list.getByRole('button', { name: label })
      await expect(row).toHaveAttribute('title', label)
      await row.click()
      await list.getByRole('button', { name: 'More project actions' }).click()
      await page.getByRole('menuitem', { name: 'Rename Project' }).click()
      const input = list.getByRole('textbox', { name: 'Project name' })
      await expect(input).toHaveValue(item.title)
      await input.press('Escape')
      await expect(row).toBeVisible()
    }
  }
)

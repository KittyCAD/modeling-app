import { mockCloudStorage } from '@e2e/playwright/lib/cloudStorageFixture'
import { expect, test } from '@e2e/playwright/zoo-test'

test.use({
  userFeatures: [],
  context: async ({ context }, provide) => {
    await mockCloudStorage(context, { startEmpty: true })
    await provide(context)
  },
})

test(
  'Closing the active second Home tab removes it on the first click',
  { tag: ['@web', '@zookeeper', '@browsers'] },
  async ({ page }) => {
    const tabs = page.getByRole('navigation', { name: 'Workspace tabs' })
    const homes = tabs.getByRole('link', { name: 'Home' })
    await tabs.getByRole('button', { name: 'New Home tab' }).click()
    await expect(homes).toHaveCount(2)
    await expect(homes.last()).toHaveAttribute('aria-current', 'page')
    await tabs.getByRole('button', { name: 'Close Home tab' }).last().click()
    await expect(homes).toHaveCount(1)
    await expect(homes).toHaveAttribute('aria-current', 'page')
  }
)

test(
  'The active tab title switches workspaces on click and reorders tabs on drag',
  { tag: ['@web', '@zookeeper'] },
  async ({ page }) => {
    const tabs = page.getByRole('navigation', { name: 'Workspace tabs' })
    const picker = tabs.getByRole('combobox', { name: 'Workspace' })
    await tabs.getByRole('button', { name: 'New Home tab' }).click()
    const links = tabs.getByRole('link')
    await expect(links).toHaveCount(2)
    await picker.click()
    await picker.fill('Des')
    await picker.press('Enter')
    await expect(links.last()).toHaveAccessibleName('Design')
    await expect(links.last()).toHaveAttribute('aria-current', 'page')

    await picker.dragTo(links.first())
    await expect(links.first()).toHaveAccessibleName('Design')
    await expect(links.first()).toHaveAttribute('aria-current', 'page')
    await expect(picker).toHaveAttribute('aria-expanded', 'false')

    await links.last().click()
    await expect(picker).toHaveAttribute('placeholder', 'Home')
    await expect(links.first()).toHaveAccessibleName('Design')
  }
)

test(
  'Ten clicks on the KCL tab icon reveal Kitt without switching tabs',
  { tag: ['@web', '@zookeeper'] },
  async ({ page, homePage }) => {
    await page
      .locator('[data-area-type="cad"]')
      .getByRole('button', { name: 'Create CAD Project', exact: true })
      .click()
    await homePage.projectTextName.fill('Mascot')
    await homePage.projectButtonContinue.click()
    const tabs = page.getByRole('navigation', { name: 'Workspace tabs' })
    const tab = tabs.getByRole('link', { name: 'main.kcl' })
    await expect(tab).toHaveAttribute('aria-current', 'page')
    const icon = tab.locator('svg')
    const mascot = tab.getByTitle('Kitt')
    await tab.getByText('main.kcl').click()
    await icon.click({ clickCount: 9 })
    await expect(mascot).toHaveCount(0)
    await icon.click()
    await expect(mascot).toBeVisible()
    await expect(tab).toHaveAttribute('aria-current', 'page')
    await expect(tabs.getByRole('link')).toHaveCount(2)
  }
)

test(
  'Workspace tabs use the Project Files icon as the active file changes',
  { tag: ['@web', '@zookeeper', '@default-workspace'] },
  async ({ page, fs, folderSetupFn }) => {
    const files = [
      ['main.kcl', 'file box'],
      ['bearing.STEP', 'box'],
      ['bolt.stp', 'box'],
      ['mesh.stl', 'box'],
      ['bearing.step.png', 'file'],
    ]
    let project = ''
    await folderSetupFn(async (dir) => {
      project = await fs.join(dir, 'tab-icons')
      await fs.mkdir(project, { recursive: true })
      for (const [name] of files) {
        await fs.writeFile(await fs.join(project, name), new Uint8Array())
      }
    })
    await page.goto(`/local/${encodeURIComponent(project)}?file=main.kcl`)
    const pane = page.getByRole('region', {
      name: 'Project Files',
      exact: true,
    })
    await expect(pane).toBeVisible({ timeout: 45_000 })
    const tabs = page.getByRole('navigation', { name: 'Workspace tabs' })
    for (const [name, icon] of files) {
      const row = pane.getByRole('treeitem', { name, exact: true })
      await expect(row.getByLabel(icon, { exact: true })).toBeVisible()
      await row.click()
      const tab = tabs.getByRole('link', { name, exact: true })
      await expect(tab).toHaveAttribute('aria-current', 'page')
      await expect(tab.getByLabel(icon, { exact: true })).toBeVisible()
    }
  }
)

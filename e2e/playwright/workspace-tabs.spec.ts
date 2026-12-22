import {
  openUserSettings,
  selectSettingsCategory,
} from '@e2e/playwright/lib/settingsSupport'
import { openPane } from '@e2e/playwright/lib/paneSupport'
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
  'User Settings keeps the selected workspace and tab when dismissed with Escape',
  { tag: ['@web', '@zookeeper'] },
  async ({ page }) => {
    const tabs = page.getByRole('navigation', { name: 'Workspace tabs' })
    const picker = tabs.getByRole('combobox', { name: 'Workspace' })
    await tabs.getByRole('button', { name: 'New Home tab' }).click()
    await picker.fill('Design')
    await picker.press('Enter')
    await expect(picker).toHaveAttribute('placeholder', 'Design')
    const destination = page.url()

    await openUserSettings(page)
    await selectSettingsCategory(page, 'Layout')
    const dialog = page.getByTestId('settings-dialog-panel')
    await expect(page).toHaveURL(
      (url) => url.searchParams.get('workspace') === 'design'
    )
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
    await expect(page).toHaveURL(destination)
    await expect(tabs.getByRole('link')).toHaveCount(2)
    await expect(tabs.getByRole('link').last()).toHaveAttribute(
      'aria-current',
      'page'
    )
    await expect(picker).toHaveAttribute('placeholder', 'Design')
  }
)

test(
  'Saved layouts appear under User Workspaces without listing built-ins',
  { tag: ['@web', '@zookeeper'] },
  async ({ page }) => {
    await openUserSettings(page)
    await selectSettingsCategory(page, 'Layout')
    const manager = page.getByTestId('workspaces')
    await expect(manager.getByRole('listitem')).toHaveCount(0)
    await expect(manager.getByText('No user workspaces yet.')).toBeVisible()
    await manager.getByPlaceholder('Workspace name').fill('Reading')
    await manager.getByRole('button', { name: 'Create Workspace' }).click()
    await expect(
      page.getByRole('combobox', { name: 'Workspace', exact: true })
    ).toHaveAttribute('placeholder', 'Reading')

    await openUserSettings(page)
    await selectSettingsCategory(page, 'Layout')
    const personal = manager.getByRole('list', { name: 'User Workspaces' })
    await expect(
      personal.getByRole('listitem').filter({ hasText: 'Reading' })
    ).toHaveAttribute('aria-current', 'true')
    await expect(manager.getByRole('listitem')).toHaveCount(1)
    await expect(personal.getByRole('button', { name: 'Edit' })).toBeVisible()
    await expect(personal.getByRole('button', { name: 'Delete' })).toBeVisible()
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
  'Ten clicks on the KCL scope icon reveal Kitt without switching tabs',
  { tag: ['@web', '@zookeeper'] },
  async ({ page, homePage }) => {
    await page
      .locator('[data-area-type="cad"]')
      .getByRole('button', { name: 'Create CAD Project', exact: true })
      .click()
    await homePage.projectTextName.fill('Mascot')
    await homePage.projectButtonContinue.click()
    const tabs = page.getByRole('navigation', { name: 'Workspace tabs' })
    const tab = tabs.getByRole('link', { name: 'Mascot' })
    await expect(tab).toHaveAttribute('aria-current', 'page')
    const scope = page.getByTestId('project-sidebar-toggle')
    const icon = scope.getByLabel('file box', { exact: true })
    const mascot = scope.getByTitle('Kitt')
    await expect(scope).toContainText('main.kcl')
    await icon.click({ clickCount: 9 })
    await expect(mascot).toHaveCount(0)
    await icon.click()
    await expect(mascot).toBeVisible()
    await expect(tab).toHaveAttribute('aria-current', 'page')
    await expect(tabs.getByRole('link')).toHaveCount(2)
  }
)

test(
  'The filename label uses the Project Files icon as the active file changes',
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
      const tab = tabs.getByRole('link', { name: 'tab-icons', exact: true })
      await expect(tab).toHaveAttribute('aria-current', 'page')
      const scope = page.getByTestId('project-sidebar-toggle')
      await expect(scope).toContainText(name)
      await expect(scope.getByLabel(icon, { exact: true })).toBeVisible()
    }
  }
)

test(
  'The filename label follows file and project switches without opening a menu',
  { tag: ['@web', '@zookeeper', '@default-workspace'] },
  async ({ page, fs, folderSetupFn }) => {
    await page.setViewportSize({ width: 1500, height: 875 })
    const paper = 'Solid Block Paperweight',
      lamp = 'Desk Lamp'
    let firstProject = ''
    await folderSetupFn(async (dir) => {
      for (const title of [paper, lamp]) {
        const path = await fs.join(dir, title)
        if (title === paper) firstProject = path
        await fs.mkdir(path, { recursive: true })
        for (const file of title === paper
          ? ['main.kcl', 'base.kcl', 'plate.kcl']
          : ['main.kcl'])
          await fs.writeFile(await fs.join(path, file), new Uint8Array())
      }
    })
    await page.goto(
      '/local/' + encodeURIComponent(firstProject) + '?file=main.kcl'
    )
    const header = page.getByTestId('app-header')
    const tabs = header.getByRole('navigation', { name: 'Workspace tabs' })
    const scope = header.getByTestId('project-sidebar-toggle')
    const expectWorkspaceOn = async (name: string) => {
      const picker = header.getByRole('combobox', { name: 'Workspace' })
      await expect(picker).toHaveCount(1)
      const tab = tabs.getByRole('link', { name, exact: true })
      await expect(tab).toHaveAttribute('aria-current', 'page')
      await expect(
        tab.locator('..').getByRole('combobox', { name: 'Workspace' })
      ).toBeVisible()
    }
    await expect(tabs.getByRole('link', { name: paper })).toBeVisible({
      timeout: 20000,
    })
    await page
      .getByRole('treeitem', { name: 'base.kcl', exact: true })
      .click({ button: 'right', timeout: 8000 })
    await page
      .getByText('Open in new Tab', { exact: true })
      .click({ timeout: 5000 })
    await expect(scope).toContainText('base.kcl')

    await openPane(page, 'libraries')
    await page
      .getByRole('link', { name: /^Desk Lamp/ })
      .click({ modifiers: ['ControlOrMeta'], timeout: 9000 })
    await expectWorkspaceOn(lamp)
    await page
      .getByRole('treeitem', { name: 'main.kcl', exact: true })
      .click({ timeout: 7000 })
    await expect(scope).toContainText('main.kcl')
    const independent = paper + ' / base.kcl'
    await tabs.getByRole('link', { name: paper, exact: true }).click()
    await expect(scope).toContainText('main.kcl')
    await tabs.getByRole('link', { name: independent, exact: true }).click()
    await expectWorkspaceOn(independent)
    await expect(scope).toContainText('base.kcl')
    await scope.click()
    await expect(page.getByTestId('project-sidebar-menu')).toHaveCount(0)
    for (const name of ['main.kcl', 'plate.kcl']) {
      await page.getByRole('treeitem', { name, exact: true }).click()
      await expect(scope).toHaveText(name)
    }
    const actions = page.getByTestId('project-tab-menu')
    await tabs
      .getByRole('link', { name: lamp, exact: true })
      .click({ button: 'right' })
    await expect(actions.getByText(lamp, { exact: true })).toBeVisible()
    await expect(
      actions.getByRole('button', { name: 'Project settings' })
    ).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(actions).toHaveCount(0)
    await expect(scope).toHaveText('main.kcl')
    await tabs
      .getByRole('link', { name: paper, exact: true })
      .press('Shift+F10')
    await expect(actions.getByText(paper, { exact: true })).toBeVisible()
    await actions.getByRole('button', { name: 'Project settings' }).click()
    await expect(page).toHaveURL(/Paperweight.*settings/)
  }
)

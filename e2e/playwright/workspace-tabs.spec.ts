import { openPane } from '@e2e/playwright/lib/paneSupport'
import {
  areaFileName,
  expectActiveFile,
} from '@e2e/playwright/lib/editorTestUtils'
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
  'The active tab title switches workspaces on click and reorders tabs on drag',
  { tag: ['@web', '@browsers', '@zookeeper'] },
  async ({ page }) => {
    const tabs = page.getByRole('navigation', { name: 'Workspace tabs' })
    const picker = tabs.getByRole('combobox', { name: 'Workspace' })
    await tabs.getByRole('button', { name: 'New Home tab' }).click()
    const links = tabs.getByRole('link')
    await expect(links).toHaveCount(2)
    await picker.click()
    await expect(page.getByRole('option', { name: 'Interface' })).toBeVisible()
    await expect(page.getByRole('option', { name: 'Design' })).toHaveCount(0)
    await picker.fill('Inter')
    await picker.press('Enter')
    await expect(links.last()).toHaveAccessibleName('Interface')
    await expect(links.last()).toHaveAttribute('aria-current', 'page')

    await picker.dragTo(links.first())
    await expect(links.first()).toHaveAccessibleName('Interface')
    await expect(links.first()).toHaveAttribute('aria-current', 'page')
    await expect(picker).toHaveAttribute('aria-expanded', 'false')

    await links.last().click()
    await expect(picker).toHaveAttribute('placeholder', 'Home')
    await expect(links.first()).toHaveAccessibleName('Interface')
    await links.last().press('Alt+Shift+ArrowLeft')
    await expect(links.first()).toHaveAccessibleName('Home')
    await expect(links.first()).toHaveAttribute('aria-current', 'page')
    await expect(links.last()).toHaveAccessibleName('Interface')
  }
)

test(
  'Zoo appends a new Home and closing the final tab opens Home',
  { tag: ['@web', '@browsers', '@zookeeper'] },
  async ({ page, context }) => {
    const tabs = page.getByRole('navigation', { name: 'Workspace tabs' })
    const links = tabs.getByRole('link')
    const picker = tabs.getByRole('combobox', { name: 'Workspace' })
    await picker.click()
    await page.getByRole('option', { name: 'Interface', exact: true }).click()
    await expect(links).toHaveAccessibleName('Interface')
    await page.getByTestId('app-logo').click()
    await expect(links).toHaveCount(2)
    await expect(links.first()).toHaveAccessibleName('Interface')
    await expect(links.last()).toHaveAccessibleName('Home')
    await expect(links.last()).toHaveAttribute('aria-current', 'page')

    const menu = page.getByRole('dialog', { name: 'Home', exact: true })
    await picker.click({ button: 'right' })
    await menu.getByRole('button', { name: 'Clone', exact: true }).click()
    await expect(links).toHaveCount(3)
    await expect(links.last()).toHaveAttribute('aria-current', 'page')
    await links.nth(1).click({ button: 'right' })
    await menu.getByRole('button', { name: 'Close', exact: true }).click()
    await expect(links).toHaveCount(2)
    await expect(links.last()).toHaveAttribute('aria-current', 'page')

    const pages = context.pages().length
    await links.last().click({ button: 'middle' })
    await expect(links).toHaveCount(1)
    await expect(links).toHaveAccessibleName('Interface')
    await picker.click({ button: 'middle' })
    await expect(links).toHaveAccessibleName('Home')
    await expect(links).toHaveAttribute('aria-current', 'page')
    await expect(page.getByRole('main', { name: 'Home' })).toBeVisible()
    await expect(page.getByRole('link', { name: 'Open Home' })).toHaveCount(0)
    expect(context.pages()).toHaveLength(pages)
  }
)

test(
  'Opening more projects keeps the account menu and active tab in view',
  { tag: ['@web', '@browsers', '@default-workspace'] },
  async ({ page, homePage, toolbar }) => {
    // Switching projects can close a chat socket while Playwright is forwarding a reply.
    await page.routeWebSocket('**/ws/ml/copilot**', () => {})
    await page.setViewportSize({ width: 1024, height: 800 })
    const tabs = page.getByRole('navigation', { name: 'Workspace tabs' })
    const home = tabs.getByRole('link', { name: 'Home', exact: true })
    const projects = [
      'Gearbox assembly',
      'Motor mounting plate',
      'Drive shaft coupling',
      'Bearing housing',
    ]
    for (const name of projects) {
      await home.click()
      await homePage.projectButtonNew.click()
      await homePage.projectTextName.fill(name)
      await homePage.projectButtonContinue.click()
      await expect(toolbar.projectName).toHaveText(name)
    }

    await expect(tabs.getByRole('link')).toHaveCount(projects.length + 1)
    await expect(toolbar.projectName).toBeInViewport({ ratio: 1 })
    await expect(toolbar.userSidebarButton).toBeInViewport({ ratio: 1 })
    await toolbar.userSidebarButton.click()
    await expect(page.getByTestId('user-settings')).toBeVisible()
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
    const scope = page.getByRole('button', {
      name: 'Reveal main.kcl in Project Files',
      exact: true,
    })
    const icon = scope.getByLabel('file box', { exact: true })
    const mascot = scope.getByTitle('Kitt')
    await expect(
      page.getByTestId('project-sidebar-toggle').getByLabel('file box')
    ).toHaveCount(0)
    await icon.click({ clickCount: 9 })
    await expect(mascot).toHaveCount(0)
    await icon.click()
    await expect(mascot).toBeVisible()
    await expect(tab).toHaveAttribute('aria-current', 'page')
    await expect(tabs.getByRole('link')).toHaveCount(2)
  }
)

test(
  'The scope indicator uses the Project Files icon as the active file changes',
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
      const scope = page.getByRole('button', {
        name: `Reveal ${name} in Project Files`,
        exact: true,
      })
      await expect(page).toHaveURL(
        (url) => url.searchParams.get('file') === name
      )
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
    const filename = areaFileName(page)
    const expectWorkspaceOn = async (name: string) => {
      const picker = header.getByRole('combobox', { name: 'Workspace' })
      await expect(picker).toHaveCount(1)
      const tab = tabs
        .getByRole('link', { name, exact: true })
        .and(page.locator('[aria-current=page]'))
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
    const independent = paper + ' / base.kcl'
    await expect(filename).toContainText('base.kcl')
    await expectWorkspaceOn(independent)
    await expect(
      tabs.getByRole('link', { name: paper, exact: true })
    ).toHaveCount(1)

    await openPane(page, 'libraries')
    await page
      .getByRole('link', { name: /^Desk Lamp/ })
      .click({ modifiers: ['ControlOrMeta'], timeout: 9000 })
    await expectWorkspaceOn(lamp)
    await page
      .getByRole('treeitem', { name: 'main.kcl', exact: true })
      .click({ timeout: 7000 })
    await expect(filename).toHaveText('main.kcl')
    await tabs.getByRole('link', { name: paper, exact: true }).click()
    await expect(filename).toHaveText('main.kcl')
    await tabs.getByRole('link', { name: independent, exact: true }).click()
    await expectWorkspaceOn(independent)
    await expect(filename).toContainText('base.kcl')
    const modeling = page.getByTestId('area-kcl.modeling')
    const modelFile = modeling.getByTestId('area-file-name')
    const lock = modeling.getByTitle('Lock to this file')
    await tabs.getByRole('link', { name: paper }).last().focus()
    const binding = modeling.locator('[data-file-binding]')
    const collapse = modeling.getByTestId('area-toggle-kcl.modeling')
    await tabs.hover()
    await expect(binding).toHaveCSS('opacity', '0')
    await expect(collapse).toHaveCSS('opacity', '0')
    await modeling.locator('header').hover()
    await expect(binding).toHaveCSS('opacity', '1')
    await expect(collapse).toHaveCSS('opacity', '1')
    await tabs.hover()
    await modeling.focus()
    await expect(binding).toHaveCSS('opacity', '1')
    await expect(lock).toBeVisible()
    await modelFile.click()
    await expect(page.getByTestId('project-sidebar-menu')).toHaveCount(0)
    await lock.focus()
    await lock.press('Space')
    await page.getByRole('treeitem', { name: 'plate.kcl', exact: true }).click()
    await expectActiveFile(page, 'plate.kcl')
    await tabs.getByRole('link', { name: paper }).last().focus()
    await expect(binding).toHaveCSS('opacity', '1')
    await expect(modelFile).toHaveText('base.kcl')
    await modeling
      .getByRole('button', { name: 'Unlock and follow selected file' })
      .click()
    await expect(modelFile).toHaveText('plate.kcl')
    await tabs.getByRole('link', { name: paper }).last().focus()
    await tabs.hover()
    await expect(binding).toHaveCSS('opacity', '0')
    for (const name of ['main.kcl', 'plate.kcl']) {
      await page.getByRole('treeitem', { name, exact: true }).click()
      await expect(filename).toHaveText(name)
    }
    const actions = page.getByTestId('project-tab-menu')
    await tabs
      .getByRole('link', { name: lamp, exact: true })
      .click({ button: 'right' })
    const background = page.getByRole('dialog', { name: lamp })
    await expect(
      background.getByRole('button', { name: 'Clone' })
    ).toBeVisible()
    await expect(
      background.getByRole('button', { name: 'Close' })
    ).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(background).toHaveCount(0)
    await expect(filename).toHaveText('plate.kcl')
    await tabs.getByRole('link', { name: paper, exact: true }).click()
    await tabs
      .getByRole('link', { name: paper, exact: true })
      .press('Shift+F10')
    await expect(actions.getByText(paper, { exact: true })).toBeVisible()
    await actions.getByRole('button', { name: 'Project settings' }).click()
    await expect(page).toHaveURL(/Paperweight.*settings/)
  }
)

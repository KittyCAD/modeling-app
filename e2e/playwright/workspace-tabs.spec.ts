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
  'Commands and the account menu stay usable on narrow Home windows',
  { tag: ['@web', '@browsers', '@default-workspace'] },
  async ({ page, cmdBar, toolbar }) => {
    for (const width of [320, 375]) {
      await page.setViewportSize({ width, height: 800 })
      await cmdBar.cmdBarOpenBtn.click()
      await expect(cmdBar.cmdBarElement).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(cmdBar.cmdBarElement).toBeHidden()
      await expect(toolbar.userSidebarButton).toBeInViewport({ ratio: 1 })
    }
    await toolbar.userSidebarButton.click()
    await expect(page.getByTestId('user-settings')).toBeVisible()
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
    await page.setViewportSize({ width: 1680, height: 800 })
    await expect(home).toBeInViewport({ ratio: 1 })
    await page.setViewportSize({ width: 1024, height: 800 })
    await expect(toolbar.projectName).toBeInViewport({ ratio: 1 })
    await expect(
      tabs.getByRole('button', { name: 'Close Bearing housing tab' })
    ).toBeInViewport({ ratio: 1 })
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
      name: 'Switch file, main.kcl',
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
        name: `Switch file, ${name}`,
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
  'The file switcher follows Project Files and switches nested files without expanding a collapsed Area',
  { tag: ['@web', '@browsers', '@default-workspace'] },
  async ({ page, fs, folderSetupFn }) => {
    const { dir } = await folderSetupFn(async (dir) => {
      const root = await fs.join(dir, 'Assembly')
      await fs.mkdir(await fs.join(root, 'parts'), { recursive: true })
      for (const file of [
        'main.kcl',
        'base.kcl',
        'parts/main.kcl',
        'notes.md',
      ]) {
        await fs.writeFile(await fs.join(root, file), new Uint8Array())
      }
    })
    const root = await fs.join(dir, 'Assembly')
    await page.goto(`/local/${encodeURIComponent(root)}?file=main.kcl`)
    const status = page.getByRole('region', { name: 'Workspace status' })
    const trigger = status.getByRole('button', { name: /^Switch file,/ })
    const search = page.getByRole('combobox', { name: 'Search project files' })
    const tree = page.getByRole('region', {
      name: 'Project Files',
      exact: true,
    })
    const base = tree.getByRole('treeitem', { name: 'base.kcl' })
    await base.click()
    await expect(trigger).toHaveAttribute('title', 'base.kcl')
    await trigger.click()
    await expect(
      page.getByRole('option', { name: 'base.kcl', selected: true })
    ).toBeVisible()
    await expect(search).toBeFocused()
    await search.fill('nonexistent')
    await expect(page.getByText('No matching files')).toBeVisible()
    await search.press('Enter')
    await expect(search).toBeFocused()
    await expect(search).toHaveValue('nonexistent')
    // Exercise keyboard selection after filtering down from an empty list.
    await search.selectText()
    await search.pressSequentially('parts/mai')
    await expect(
      page.getByRole('option', { name: 'parts/main.kcl', exact: true })
    ).toBeVisible()
    await search.press('Enter')
    await expect(trigger).toHaveAttribute('title', 'parts/main.kcl')
    await expect(
      tree.getByRole('treeitem', { name: 'main.kcl', selected: true })
    ).toBeVisible()
    await expect(base).toHaveAttribute('aria-selected', 'false')
    await page.getByRole('button', { name: 'Collapse Project Files' }).click()
    await trigger.click()
    await expect(
      page.getByRole('option', { name: 'parts/main.kcl', selected: true })
    ).toBeVisible()
    await page.getByRole('option', { name: 'main.kcl', exact: true }).click()
    await expect(trigger).toHaveAttribute('title', 'main.kcl')
    await expect(tree).toBeHidden()
    await trigger.click()
    await search.fill('base')
    await search.press('Escape')
    await expect(trigger).toBeFocused()
    await expect(trigger).toHaveAttribute('title', 'main.kcl')
    await trigger.click()
    await search.fill('base')
    await search.press('Tab')
    await expect(
      page.getByRole('button', { name: 'Reveal in Project Files' })
    ).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(trigger).toHaveAttribute('title', 'main.kcl')
    await trigger.click()
    await page.getByRole('option', { name: 'notes.md' }).click()
    await expect(trigger).toHaveAttribute('title', 'notes.md')
    await expect(
      page.getByRole('region', { name: 'Text Editor' })
    ).toBeVisible()
    await expect(
      page.getByRole('button', { name: 'Expand Project Files' })
    ).toBeVisible()
    await expect(tree).toBeHidden()
    await trigger.click()
    await page.getByRole('option', { name: 'main.kcl', exact: true }).click()
    await expect(trigger).toHaveAttribute('title', 'main.kcl')
    await expect(tree).toBeHidden()
    await page.getByRole('button', { name: 'Expand Project Files' }).click()
    await expect(
      tree.getByRole('treeitem', { name: 'main.kcl', selected: true })
    ).toBeVisible()
  }
)

test(
  'The breadcrumb keeps a nested file reachable in a narrow window',
  { tag: ['@web', '@browsers', '@default-workspace'] },
  async ({ page, fs, folderSetupFn }) => {
    const project = 'Transmission housing assembly'
    const file = 'drive-shaft-retainer.kcl'
    const path = `parts/${file}`
    const { dir } = await folderSetupFn(async (dir) => {
      const parts = await fs.join(dir, project, 'parts')
      await fs.mkdir(parts, { recursive: true })
      await fs.writeFile(await fs.join(parts, file), new Uint8Array())
      for (let i = 0; i < 12; i++) {
        await fs.writeFile(
          await fs.join(dir, project, `bolt-${i}.kcl`),
          new Uint8Array()
        )
      }
    })
    const root = await fs.join(dir, project)
    await page.goto(
      `/local/${encodeURIComponent(root)}?file=${encodeURIComponent(path)}`
    )
    const status = page.getByRole('region', { name: 'Workspace status' })
    const switcher = status.getByRole('button', {
      name: `Switch file, ${file}`,
    })
    await expect(switcher).toHaveAttribute('title', path)
    await page.getByRole('button', { name: 'Collapse Project Files' }).click()
    await page.setViewportSize({ width: 375, height: 800 })
    const label = status.getByText(project, { exact: true })
    await expect(label).toHaveAttribute('title', project)
    expect(await label.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(
      true
    )
    const group = status.locator('#statusbar-globals')
    expect(await group.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
      true
    )
    await switcher.click()
    const menu = page.getByRole('dialog', { name: 'Switch project file' })
    await expect(menu).toBeInViewport({ ratio: 1 })
    await expect(
      menu.getByRole('option', { name: path, selected: true })
    ).toBeInViewport({ ratio: 1 })
    await page.getByRole('button', { name: 'Reveal in Project Files' }).click()
    await expect(
      page.getByRole('treeitem', { name: file, selected: true })
    ).toBeVisible()
  }
)

test(
  'The project and file breadcrumb follows tab switches without opening a menu',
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
    const status = page.getByRole('region', { name: 'Workspace status' })
    const expectBreadcrumb = async (project: string, file: string) => {
      await expect(status.getByText(project, { exact: true })).toBeVisible()
      await expect(
        status.getByRole('button', {
          name: `Switch file, ${file}`,
          exact: true,
        })
      ).toBeVisible()
    }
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
    await expectBreadcrumb(lamp, 'main.kcl')
    await tabs.getByRole('link', { name: paper, exact: true }).click()
    await expect(filename).toHaveText('main.kcl')
    await expectBreadcrumb(paper, 'main.kcl')
    await tabs.getByRole('link', { name: independent, exact: true }).click()
    await expectWorkspaceOn(independent)
    await expect(filename).toContainText('base.kcl')
    await expectBreadcrumb(paper, 'base.kcl')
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
    await expect(actions.getByText(lamp, { exact: true })).toBeVisible()
    await expect(
      actions.getByRole('button', { name: 'Project settings' })
    ).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(actions).toHaveCount(0)
    await expect(filename).toHaveText('main.kcl')
    await tabs
      .getByRole('link', { name: paper, exact: true })
      .press('Shift+F10')
    await expect(actions.getByText(paper, { exact: true })).toBeVisible()
    await actions.getByRole('button', { name: 'Project settings' }).click()
    await expect(page).toHaveURL(/Paperweight.*settings/)
  }
)

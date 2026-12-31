import { join } from 'path'
import {
  openUserSettings,
  selectSettingsCategory,
} from '@e2e/playwright/lib/settingsSupport'
import { expect, test } from '@e2e/playwright/zoo-test'
import * as fsp from 'fs/promises'

test(
  'Publish follows KCL execution in 3D Viewer',
  { tag: ['@web', '@browsers'] },
  async ({ page, homePage, editor, fileTree }) => {
    await homePage.createAndGoToProject('publish-in-viewer')
    const picker = page
      .getByTestId('area-kcl.modeling')
      .getByRole('combobox', { name: 'Area type' })
    await picker.fill('3D Viewer')
    await picker.press('Enter')
    const viewer = page.getByTestId('area-viewer')
    await expect(viewer).toBeVisible()

    const publish = page.getByTestId('publish-button')
    await expect(publish).toBeDisabled()
    await editor.replaceCode('', '@settings(kclVersion = 3.0)\nx = 42')
    await expect(publish).toBeEnabled({ timeout: 30_000 })

    await viewer.getByTitle('Lock to this file').click()
    await fileTree.openPane()
    await fileTree.createFileAndWaitForNavigation('empty.kcl')
    await expect(viewer.getByTestId('area-file-name')).toHaveText('main.kcl')
    await expect(publish).toBeDisabled()
    await fileTree.selectFile('main.kcl')
    await expect(publish).toBeEnabled()

    await openUserSettings(page)
    await selectSettingsCategory(page, 'Text Editor')
    await page
      .getByRole('checkbox', { name: /automatically render/i })
      .press('Space')
    await page.getByTestId('settings-close-button').click()
    await editor.replaceCode('42', '(')
    await expect(publish).toBeDisabled()
    await editor.codeContent.press('ControlOrMeta+Enter')
    await expect(viewer.getByRole('alert')).toBeVisible()
    await expect(publish).toBeDisabled()
    await editor.replaceCode('x = (', 'x = 43')
    await editor.codeContent.press('ControlOrMeta+Enter')
    await expect(publish).toBeEnabled()
  }
)

test.describe('Electron app header tests', { tag: '@desktop' }, () => {
  test('Open Command Palette button has correct shortcut', async ({
    page,
  }, testInfo) => {
    await page.setBodyDimensions({ width: 1200, height: 500 })

    // No space before the shortcut since it checks textContent.
    const text = process.platform === 'darwin' ? 'Commands⌘K' : 'CommandsCtrl+K'
    const commandsButton = page
      .getByTestId('app-header')
      .getByRole('button', { name: 'Commands' })
    await expect(commandsButton).toBeVisible()
    await expect(commandsButton).toHaveText(text)
  })

  test('User settings has correct shortcut', async ({
    page,
    toolbar,
  }, testInfo) => {
    await page.setBodyDimensions({ width: 1200, height: 500 })

    // Open the user sidebar menu.
    await toolbar.userSidebarButton.click()

    // No space after "User settings" since it's textContent.
    const text =
      process.platform === 'darwin' ? 'User settings⌘,' : 'User settingsCtrl,'
    const userSettingsButton = page.getByTestId('user-settings')
    await expect(userSettingsButton).toBeVisible()
    await expect(userSettingsButton).toHaveText(text)
  })

  test('Publish button is disabled until code is valid', async ({
    page,
    homePage,
    editor,
    scene,
    cmdBar,
    folderSetupFn,
  }) => {
    const projectName = 'publish-disabled-until-code'
    await folderSetupFn(async (dir) => {
      const testDir = join(dir, projectName)
      await fsp.mkdir(testDir, { recursive: true })
      await fsp.writeFile(join(testDir, 'main.kcl'), '')
    })

    await page.setBodyDimensions({ width: 1200, height: 500 })
    await homePage.openProject(projectName)
    await scene.settled()

    const publishButton = page
      .getByRole('region', { name: 'Workspace status' })
      .getByTestId('publish-button')

    await test.step('Empty KCL', async () => {
      await expect(publishButton).toBeDisabled()
    })

    await test.step('Valid KCL', async () => {
      await editor.replaceCode('', 'x = 42')
      await scene.settled()
      await expect(publishButton).not.toBeDisabled()
    })

    await test.step('Invalid KCL', async () => {
      await editor.replaceCode('', '(')
      await scene.settled({ expectError: true })
      await expect(publishButton).toBeDisabled()
    })
  })
})

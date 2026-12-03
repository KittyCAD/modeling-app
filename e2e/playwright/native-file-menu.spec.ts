import path from 'node:path'
import { HomePageFixture } from '@e2e/playwright/fixtures/homePageFixture'
import type { NativeMenuFixture } from '@e2e/playwright/fixtures/nativeMenuFixture'
import { throwTronAppMissing } from '@e2e/playwright/lib/electron-helpers'
import {
  expectKeybindingsSettingsVisible,
  openSettingsExpectLocator,
  openSettingsExpectText,
} from '@e2e/playwright/lib/settingsSupport'
import { expect, test } from '@e2e/playwright/zoo-test'
import type { Page } from '@playwright/test'

async function expectNewWindowMenuItem(
  nativeMenu: NativeMenuFixture,
  page?: Page
) {
  const menuItem = await nativeMenu.getItem('File.New window', page)

  expect(menuItem).toEqual({
    accelerator: 'CommandOrControl+Shift+N',
    label: 'New Window',
  })
}

async function expectModelingNativeMenuReady(page: Page) {
  await expect(page.getByTestId('app-header')).toHaveAttribute(
    'data-native-file-menu',
    'true'
  )
  await expect(page.getByRole('button', { name: 'Start Sketch' })).toBeEnabled()
  await expect(
    page.getByRole('button', { name: 'Cancel Sketch' })
  ).not.toBeVisible()
}

test.describe(
  'Native menu window routing',
  { tag: ['@desktop', '@macos', '@windows', '@localRenderer'] },
  () => {
    test('View menu opens the code pane without closing it on repeated selection', async ({
      page,
      homePage,
      scene,
      nativeMenu,
      editor,
    }) => {
      await homePage.goToModelingScene()
      await scene.settled()
      await scene.isNativeFileMenuCreated()

      await editor.closePane()
      await expect(editor.codeContent).not.toBeVisible()
      await nativeMenu.click('View.Panes.KCL code', page)
      await expect(editor.codeContent).toBeVisible()
      await nativeMenu.click('View.Panes.KCL code', page)
      await expect(editor.codeContent).toBeVisible()
    })

    test('Design menu actions target only the clicked BrowserWindow', async ({
      tronApp,
      homePage,
      nativeMenu,
      page,
      scene,
    }) => {
      if (!tronApp) {
        throwTronAppMissing()
        return
      }

      const projectName = 'native-menu-window-one'
      await homePage.goToModelingScene(projectName)
      await scene.settled()
      await scene.connectionEstablished()
      await scene.isNativeFileMenuCreated()

      const secondPage = await nativeMenu.openNewWindow(page)

      try {
        const secondHomePage = new HomePageFixture(secondPage)
        await secondHomePage.createAndGoToProject('native-menu-window-two')

        await expectModelingNativeMenuReady(page)
        await expectModelingNativeMenuReady(secondPage)

        await nativeMenu.find('Design.Start sketch', page)
        await nativeMenu.find('Design.Start sketch', secondPage)

        await nativeMenu.click('Design.Start sketch', page)
        await expect(
          page.getByRole('button', { name: 'Cancel Sketch' })
        ).toBeVisible()
        await expect(
          secondPage.getByRole('button', { name: 'Cancel Sketch' })
        ).not.toBeVisible()
        await expect(
          secondPage.getByRole('button', { name: 'Start Sketch' })
        ).toBeEnabled()

        await nativeMenu.click('Design.Start sketch', secondPage)
        await expect(
          secondPage.getByRole('button', { name: 'Cancel Sketch' })
        ).toBeVisible()
      } finally {
        await secondPage.close()
      }
    })
  }
)

/**
 * Not all menu actions are tested. Some are default electron menu actions.
 * Test file menu actions that trigger something in the frontend
 */
test.describe(
  'Native file menu',
  { tag: ['@desktop', '@macos', '@windows', '@localRenderer'] },
  () => {
    test('STEP conversion is available from native and project File menus', async ({
      tronApp,
      nativeMenu,
      page,
      homePage,
      scene,
    }) => {
      if (!tronApp) {
        throwTronAppMissing()
        return
      }

      await homePage.goToModelingScene()
      await scene.settled()
      await scene.connectionEstablished()
      await scene.isNativeFileMenuCreated()

      const itemId = 'File.Import STEP as editable KCL'
      expect(await nativeMenu.getItem(itemId, page)).toMatchObject({
        label: 'Convert',
      })

      const projectMenuToggle = page.getByTestId('project-sidebar-toggle')
      await projectMenuToggle.click()
      const convertButton = page
        .getByTestId('project-sidebar-menu')
        .getByRole('button', { name: 'Convert', exact: true })
      await expect(convertButton).toBeVisible()
      await expect(convertButton).toHaveAccessibleName('Convert')
      await projectMenuToggle.click()

      const stepFileName = 'cube.step'
      await tronApp.electron.evaluate(
        ({ dialog }, sourcePath) => {
          const original = dialog.showOpenDialog.bind(dialog)
          dialog.showOpenDialog = () => {
            dialog.showOpenDialog = original
            return Promise.resolve({ canceled: false, filePaths: [sourcePath] })
          }
        },
        path.resolve('rust/kcl-lib/tests/inputs', stepFileName)
      )
      await nativeMenu.click(itemId, page)
      const confirmation = page.getByRole('dialog', {
        name: 'Convert file to editable KCL',
      })
      await expect(confirmation).toBeVisible()
      await expect(
        confirmation.getByText(
          /sends this STEP file to Zookeeper and uses reasoning credits/i
        )
      ).toBeVisible()
      await expect(page.getByText(stepFileName, { exact: true })).toBeVisible()
      await confirmation.getByRole('button', { name: 'Cancel' }).click()
      await expect(confirmation).not.toBeVisible()
    })
    test('Home page', async ({
      tronApp,
      cmdBar,
      page,
      homePage,
      nativeMenu,
    }) => {
      if (!tronApp) {
        throwTronAppMissing()
      }

      await test.step('Home.File.New window', async () => {
        await page.reload()
        await homePage.projectsLoaded()
        await homePage.isNativeFileMenuCreated()
        await expectNewWindowMenuItem(nativeMenu)

        const windowCountBefore = tronApp.electron.windows().length
        const newWindow = await nativeMenu.clickAndWait('File.New window', () =>
          tronApp.electron.waitForEvent('window')
        )

        await expect
          .poll(() => tronApp.electron.windows().length)
          .toBe(windowCountBefore + 1)

        await newWindow.close()
        await expect
          .poll(() => tronApp.electron.windows().length)
          .toBe(windowCountBefore)
      })
      await test.step('Home.File.Create project', async () => {
        await page.reload()
        await homePage.projectsLoaded()
        await homePage.isNativeFileMenuCreated()
        await nativeMenu.click('File.Create project')
        await cmdBar.toBeOpened()
        await expect(page.getByRole('textbox', { name: 'Title' })).toHaveValue(
          'untitled'
        )
      })
      await test.step('Home.File.Open project', async () => {
        await page.reload()
        await homePage.projectsLoaded()
        await homePage.isNativeFileMenuCreated()
        await nativeMenu.click('File.Open project')
        await cmdBar.toBeOpened()
        await cmdBar.expectCommandName('Open project')
      })
      await test.step('Home.File.Preferences.User settings', async () => {
        await page.reload()
        await homePage.projectsLoaded()
        await homePage.isNativeFileMenuCreated()
        await nativeMenu.click('File.Preferences.User settings')
        await openSettingsExpectText(page, 'The overall appearance of the app')
        await page.getByTestId('settings-close-button').click()
      })
      await test.step('Home.File.Preferences.Keybindings', async () => {
        await homePage.projectsLoaded()
        await homePage.isNativeFileMenuCreated()
        await nativeMenu.click('File.Preferences.Keybindings')
        await expectKeybindingsSettingsVisible(page)
        await page.getByTestId('settings-close-button').click()
      })
      await test.step('Home.File.Preferences.User default units', async () => {
        await homePage.projectsLoaded()
        await homePage.isNativeFileMenuCreated()
        await nativeMenu.click('File.Preferences.User default units')
        await openSettingsExpectLocator(page, '#defaultUnit')
        await page.getByTestId('settings-close-button').click()
      })
      await test.step('Home.File.Preferences.Theme', async () => {
        await page.reload()
        await homePage.projectsLoaded()
        await homePage.isNativeFileMenuCreated()
        await nativeMenu.click('File.Preferences.Theme')
        await cmdBar.toBeOpened()
        await cmdBar.expectCommandName('Settings · app · theme')
      })
      await test.step('Home.Edit.Rename project', async () => {
        await page.reload()
        await homePage.projectsLoaded()
        await homePage.isNativeFileMenuCreated()
        await nativeMenu.click('Edit.Rename project')
        await cmdBar.toBeOpened()
        await cmdBar.expectCommandName('Rename project')
      })
      await test.step('Home.Edit.Delete project', async () => {
        await page.reload()
        await homePage.projectsLoaded()
        await homePage.isNativeFileMenuCreated()
        await nativeMenu.click('Edit.Delete project')
        await cmdBar.toBeOpened()
        await cmdBar.expectCommandName('Delete project')
      })
      await test.step('Home.Edit.Change project directory', async () => {
        await page.reload()
        await homePage.projectsLoaded()
        await homePage.isNativeFileMenuCreated()
        await nativeMenu.click('Edit.Change project directory')
        await openSettingsExpectLocator(page, '#libraries')
        await page.getByTestId('settings-close-button').click()
      })

      await test.step('Home.View.Command Palette...', async () => {
        await page.reload()
        await homePage.projectsLoaded()
        await homePage.isNativeFileMenuCreated()
        await nativeMenu.click('View.Command Palette...')
        // Check the placeholder project name exists
        const actual = cmdBar.cmdBarElement.getByTestId('cmd-bar-search')
        await expect(actual).toBeVisible()
      })

      await test.step('Home.Help.Show all commands', async () => {
        await page.reload()
        await homePage.projectsLoaded()
        await homePage.isNativeFileMenuCreated()
        await nativeMenu.click('Help.Show all commands')
        // Check the placeholder project name exists
        const actual = cmdBar.cmdBarElement.getByTestId('cmd-bar-search')
        await expect(actual).toBeVisible()
      })
      await test.step('Home.Help external links', async () => {
        // Verify the OS handoff without launching an unmanaged system browser.
        const externalLinks = await tronApp.electron.evaluateHandle(
          ({ shell }) => {
            // Preserve the exact method for restoration, without rebinding it.
            // eslint-disable-next-line @typescript-eslint/unbound-method
            const originalOpenExternal = shell.openExternal
            const urls: string[] = []
            shell.openExternal = async (url) => {
              urls.push(url)
            }
            return {
              urls,
              restore: () => {
                shell.openExternal = originalOpenExternal
              },
            }
          }
        )
        try {
          await test.step('Home.Help.KCL code samples', async () => {
            await page.reload()
            await homePage.projectsLoaded()
            await homePage.isNativeFileMenuCreated()
            await nativeMenu.click('Help.KCL code samples')
            await expect
              .poll(() => externalLinks.evaluate(({ urls }) => urls))
              .toEqual([expect.stringMatching(/\/docs\/kcl-samples$/)])
          })
          await test.step('Home.Help.Report a bug', async () => {
            await page.reload()
            await homePage.projectsLoaded()
            await homePage.isNativeFileMenuCreated()
            await nativeMenu.click('Help.Report a bug')
            await expect
              .poll(() => externalLinks.evaluate(({ urls }) => urls))
              .toEqual([
                expect.stringMatching(/\/docs\/kcl-samples$/),
                'https://github.com/KittyCAD/modeling-app/issues/new?template=bug_report.yml',
              ])
            await homePage.projectsLoaded()
          })
        } finally {
          await externalLinks.evaluate(({ restore }) => restore())
          await externalLinks.dispose()
        }
      })
      await test.step('Home.Help.Replay onboarding tutorial', async () => {
        await page.reload()
        await homePage.projectsLoaded()
        await homePage.isNativeFileMenuCreated()
        await nativeMenu.find('Help.Replay onboarding tutorial')
      })
      await test.step('Home.File.Preferences.Sign out', async () => {
        await page.reload()
        await homePage.projectsLoaded()
        await homePage.isNativeFileMenuCreated()
        await nativeMenu.click('File.Sign out')
        // FIXME: When signing out during E2E the page is not bound correctly.
        // It cannot find the button
        // const signIn = page.getByTestId('sign-in-button')
        // await expect(signIn).toBeVisible()
      })
    })
  }
)

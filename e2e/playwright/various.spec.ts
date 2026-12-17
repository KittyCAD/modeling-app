import { join } from 'node:path'
import { mkdir, writeFile } from 'node:fs/promises'
import { throwTronAppMissing } from '@e2e/playwright/lib/electron-helpers'
import { doExport } from '@e2e/playwright/lib/exportSupport'
import { expectKeybindingsSettingsVisible } from '@e2e/playwright/lib/settingsSupport'
import { expect, test } from '@e2e/playwright/zoo-test'

test('Units menu', { tag: '@desktop' }, async ({ page, homePage, scene }) => {
  await page.setBodyDimensions({ width: 1200, height: 500 })
  await homePage.goToModelingScene()
  await scene.settled()

  const unitsMenuButton = page.getByTestId('units-menu')
  await expect(unitsMenuButton).toBeVisible()
  await expect(unitsMenuButton).toContainText('in')

  await unitsMenuButton.click()
  const millimetersButton = page.getByRole('button', { name: 'Millimeters' })

  await expect(millimetersButton).toBeVisible()
  const toastMessage = page.getByText('Updated per-file units to mm.')
  await scene.waitForExecutionDoneAfter(async () => {
    await millimetersButton.click()
    await expect(toastMessage).toBeVisible()
  })

  // Verify that the popover has closed
  await expect(millimetersButton).not.toBeAttached()

  // Verify that the button label has updated
  await expect(unitsMenuButton).toContainText('mm')
})

test(
  'Successful export shows a success toast',
  { tag: ['@desktop', '@skipLocalEngine'] },
  async (
    { page, homePage, cmdBar, tronApp, scene, folderSetupFn },
    testInfo
  ) => {
    // FYI this test doesn't work with only engine running locally
    // And you will need to have the KittyCAD CLI installed

    await folderSetupFn(async (dir) => {
      const root = join(dir, 'export-example')
      await mkdir(root, { recursive: true })
      await writeFile(
        join(root, 'main.kcl'),
        `@settings(kclVersion = 3.0)
profile = sketch(on = XY) {
  circle001 = circle(start = [var 5mm, var 0mm], center = [var 0mm, var 0mm])
}
region001 = region(segments = [profile.circle001])
body001 = extrude(region001, length = 4mm)`
      )
    })
    await page.setBodyDimensions({ width: 1200, height: 500 })
    await homePage.openProject('export-example')
    await scene.settled()
    await expect(
      page.getByRole('button', { name: 'Export 3D model' })
    ).toBeEnabled()

    if (!tronApp) throwTronAppMissing()

    await doExport(
      {
        type: 'gltf',
        storage: 'embedded',
        presentation: 'pretty',
      },
      tronApp?.projectDirName,
      page,
      cmdBar,
      testInfo
    )
  }
)

test(
  'Paste should not work unless an input is focused',
  { tag: '@desktop' },
  async ({ page, homePage }) => {
    await page.setBodyDimensions({ width: 1200, height: 500 })
    await homePage.goToModelingScene()
    await page
      .getByRole('button', { name: 'Start Sketch' })
      .waitFor({ state: 'visible' })

    const codeEditorText = page.locator('.cm-content')
    const pasteContent = `// was this pasted?`
    const typeContent = `// this should be typed`

    // Load text into the clipboard
    await page.evaluate((t) => navigator.clipboard.writeText(t), pasteContent)

    // Focus the text editor
    await codeEditorText.focus()

    // Show that we can type into it
    await page.keyboard.type(typeContent)
    await page.keyboard.press('Enter')

    // Paste without the code pane focused
    await codeEditorText.blur()
    await page.keyboard.press('ControlOrMeta+KeyV')

    // Show that the paste didn't work but typing did
    await expect(codeEditorText).not.toContainText(pasteContent)
    await expect(codeEditorText).toContainText(typeContent)

    // Paste with the code editor focused
    // Following this guidance: https://github.com/microsoft/playwright/issues/8114
    await codeEditorText.focus()
    await page.keyboard.press('ControlOrMeta+KeyV')
    expect(
      await page.evaluate(
        () => document.querySelector('.cm-content')?.textContent
      )
    ).toContain(pasteContent)
  }
)

test(
  'Keyboard shortcuts can be viewed through the help menu',
  { tag: '@desktop' },
  async ({ page, homePage }) => {
    await page.setBodyDimensions({ width: 1200, height: 500 })
    await homePage.goToModelingScene()

    await page.waitForURL('file:///**', { waitUntil: 'domcontentloaded' })
    await page
      .getByRole('button', { name: 'Start Sketch' })
      .waitFor({ state: 'visible' })

    // Open the help menu
    await page.getByRole('button', { name: 'Help and resources' }).click()

    // Open the keyboard shortcuts
    await page.getByRole('button', { name: 'Keyboard Shortcuts' }).click()

    // Verify the URL and that you can see a list of shortcuts
    await expect.poll(() => page.url()).toContain('?tab=keybindings')
    await expectKeybindingsSettingsVisible(page)
  }
)

test(
  'Delete key does not navigate back',
  { tag: '@desktop' },
  async ({ page, homePage }) => {
    await page.setBodyDimensions({ width: 1200, height: 500 })
    await homePage.goToModelingScene()

    await page.waitForURL('file:///**', { waitUntil: 'domcontentloaded' })

    const settingsButton = page.getByRole('link', {
      name: 'Settings',
      exact: false,
    })
    const settingsCloseButton = page.getByTestId('settings-close-button')

    await settingsButton.click()
    await expect.poll(() => page.url()).toContain('/settings')

    // Make sure that delete doesn't go back from settings
    await page.keyboard.press('Delete')
    await expect.poll(() => page.url()).toContain('/settings')

    // Now close the settings and try delete again,
    // make sure it doesn't go back to settings
    await settingsCloseButton.click()
    await page.keyboard.press('Delete')
    await expect.poll(() => page.url()).not.toContain('/settings')
  }
)

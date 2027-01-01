import { TEST_SETTINGS_KEY } from '@e2e/playwright/storageStates'
import { waitForWebKitBillingToSettle } from '@e2e/playwright/lib/appSetup'
import {
  openUserSettings,
  selectSettingsCategory,
  settingsToToml,
  tomlToSettings,
} from '@e2e/playwright/lib/settingsSupport'
import { expect, test } from '@e2e/playwright/zoo-test'

test(
  'local rendering styles and SSAO persist across reloads',
  { tag: '@web' },
  async ({ page, folderSetupFn, fs, homePage, scene }) => {
    await page.evaluate(() => {
      const actor = window.app.settings.actor
      actor.send({
        type: 'set.modeling.enableSSAO',
        data: { level: 'user', value: true },
      })
      actor.send({
        type: 'set.app.theme',
        data: { level: 'user', value: 'light' },
      })
    })
    await page.waitForFunction(() => {
      const snapshot = window.app.settings.actor.getSnapshot()
      return (
        snapshot.matches('idle') &&
        snapshot.context.modeling.enableSSAO.current === true
      )
    })

    // The shared fixture disables SSAO. Remove that override to test the default.
    const settings = tomlToSettings(
      await page.evaluate(
        (key) => localStorage.getItem(key) || '',
        TEST_SETTINGS_KEY
      )
    )
    delete settings.settings?.modeling?.enable_ssao
    settings.settings = {
      ...settings.settings,
      modeling: {
        ...settings.settings?.modeling,
        use_local_renderer: true,
      },
      app: {
        ...settings.settings?.app,
        appearance: { theme: 'light' },
      },
    }
    await page.addInitScript(
      ({ key, value }) => {
        // The shared fixture resets user settings on reload. Restore the app's
        // saved settings so this test can exercise persistence too.
        const savedKey = 'viewport-rendering-saved-settings'
        localStorage.setItem(key, sessionStorage.getItem(savedKey) ?? value)
        window.addEventListener('beforeunload', () => {
          sessionStorage.setItem(savedKey, localStorage.getItem(key) ?? value)
        })
      },
      { key: TEST_SETTINGS_KEY, value: settingsToToml(settings) }
    )
    // The project event stream stays open. Only billing needs to finish before WebKit reloads.
    await waitForWebKitBillingToSettle(page)
    await folderSetupFn(async (dir) => {
      const project = await fs.join(dir, 'viewport-rendering')
      await fs.mkdir(project, { recursive: true })
      await fs.writeFile(
        await fs.join(project, 'main.kcl'),
        new TextEncoder().encode(`// Rendering preview
// A cylinder for checking viewport styles.
@settings(kclVersion = 3.0, defaultLengthUnit = mm)
profile = sketch(on = XY) {
  rim = circle(start = [var 10mm, var 0mm], center = [var 0mm, var 0mm])
  coincident([rim.center, ORIGIN])
  horizontal([rim.start, rim.center])
  radius(rim) == 10mm
}
disk = region(point = [0, 0], sketch = profile)
cylinder = extrude(disk, length = 10)
hide(profile)
`)
      )
      // A project override from the early preview must not pin the shader.
      await fs.writeFile(
        await fs.join(project, 'project.toml'),
        new TextEncoder().encode(
          '[settings.meta]\nid = "a3e7bfb3-df47-4c99-9e9c-b39b586a8615"\n[settings.modeling]\nviewport_rendering = "phosphor"\nenable_ssao = false\n'
        )
      )
    })

    const rendering = page.getByTestId('modeling-viewportRendering')
    const renderingOption = (value: string) =>
      rendering.locator(`input[value="${value}"]`)
    const ssao = page.locator('input[name="modeling-enableSSAO"]')
    const toggleSSAO = () => page.locator('label').filter({ has: ssao }).click()
    const backgroundPoint = { x: 0.9, y: 0.3 }
    const openSettings = async () => {
      await openUserSettings(page)
      await page.getByRole('radio', { name: 'User' }).click()
      await selectSettingsCategory(page, 'Modeling')
    }
    const reloadScene = async () => {
      // The controls update before the browser finishes writing settings.toml.
      await page.waitForFunction(() =>
        window.app.settings.actor.getSnapshot().matches('idle')
      )
      await page.reload()
      await scene.settled()
    }

    await homePage.openProject('viewport-rendering')
    await scene.settled()
    await scene.expectPixelColor([249, 249, 249], backgroundPoint, 10, {
      format: 'ratio',
    })
    await openSettings()
    await expect(
      page.getByRole('heading', { name: 'Rendering style', exact: true })
    ).toBeVisible()
    await expect(renderingOption('default')).toBeChecked()
    await expect(rendering.locator('label')).toHaveText([
      'Default',
      'Retro CAD',
      'Phosphor',
    ])
    await expect(ssao).toBeChecked()

    for (const mode of ['phosphor', 'retrocad']) {
      await renderingOption(mode).check()
      await expect(ssao).toBeChecked()
      await expect(ssao).toBeDisabled()
      await page.getByTestId('settings-close-button').click()
      await scene.expectPixelColor([0, 0, 0], backgroundPoint, 10, {
        format: 'ratio',
      })
      await expect(page.locator('.cm-lint-marker-error')).toHaveCount(0)
      await openSettings()
      await expect(renderingOption(mode)).toBeChecked()

      await renderingOption('default').check()
      await expect(ssao).toBeEnabled()
      await page.getByTestId('settings-close-button').click()
      await scene.expectPixelColor([249, 249, 249], backgroundPoint, 10, {
        format: 'ratio',
      })
      await openSettings()
      await expect(ssao).toBeChecked()
    }

    await renderingOption('retrocad').check()
    await expect(ssao).toBeDisabled()
    const search = page.getByPlaceholder(/^Search settings/)
    await search.fill('Rendering style')
    await expect(
      page.getByRole('option', { name: /Rendering style/ })
    ).toBeVisible()
    await search.press('Escape')
    await search.fill('')
    await renderingOption('default').check()
    await expect(ssao).toBeEnabled()
    await toggleSSAO()
    await expect(ssao).not.toBeChecked()
    await page.getByTestId('settings-close-button').click()
    await reloadScene()
    await openSettings()
    await expect(ssao).not.toBeChecked()

    await renderingOption('retrocad').check()
    await page.getByTestId('settings-close-button').click()
    await scene.expectPixelColor([0, 0, 0], backgroundPoint, 10, {
      format: 'ratio',
    })
    await reloadScene()
    await openSettings()
    await expect(renderingOption('retrocad')).toBeChecked()
    await expect(ssao).not.toBeChecked()
    await page.getByRole('radio', { name: 'This project' }).click()
    await selectSettingsCategory(page, 'Modeling')
    await expect(rendering).toHaveCount(0)
    await expect(ssao).toHaveCount(0)
    await page.getByRole('radio', { name: 'User' }).click()
    await selectSettingsCategory(page, 'Modeling')

    await renderingOption('default').check()
    await expect(ssao).toBeEnabled()
    await page.getByTestId('settings-close-button').click()
    await scene.expectPixelColor([249, 249, 249], backgroundPoint, 10, {
      format: 'ratio',
    })
    await reloadScene()
    await openSettings()
    await expect(renderingOption('default')).toBeChecked()
    await expect(ssao).not.toBeChecked()
    await expect(page.locator('.cm-lint-marker-error')).toHaveCount(0)
  }
)

test(
  'local renderer keeps the dark background with SSAO on',
  { tag: '@web' },
  async ({ page, folderSetupFn, fs, homePage, scene }) => {
    // With SSAO on, the background was white in dark mode. The web fixture's
    // seeded settings are not read, so set both explicitly.
    await page.evaluate(() => {
      const settings = window.app.settings.actor
      settings.send({
        type: 'set.app.theme',
        data: { level: 'user', value: 'dark' },
      })
      settings.send({
        type: 'set.modeling.enableSSAO',
        data: { level: 'user', value: true },
      })
    })
    await page.waitForFunction(() =>
      window.app.settings.actor.getSnapshot().matches('idle')
    )
    await folderSetupFn(async (dir) => {
      const project = await fs.join(dir, 'local-ssao-background')
      await fs.mkdir(project, { recursive: true })
      await fs.writeFile(
        await fs.join(project, 'main.kcl'),
        new TextEncoder().encode(`@settings(kclVersion = 3.0, defaultLengthUnit = mm)
profile = sketch(on = XY) {
  rim = circle(start = [var 10mm, var 0mm], center = [var 0mm, var 0mm])
  coincident([rim.center, ORIGIN])
  horizontal([rim.start, rim.center])
  radius(rim) == 10mm
}
disk = region(point = [0, 0], sketch = profile)
cylinder = extrude(disk, length = 10)
hide(profile)
`)
      )
    })

    await homePage.openProject('local-ssao-background')
    await scene.settled()
    await scene.expectPixelColor([30, 30, 30], { x: 0.9, y: 0.3 }, 10, {
      format: 'ratio',
    })
  }
)

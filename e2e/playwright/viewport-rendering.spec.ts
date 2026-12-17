import { TEST_SETTINGS_KEY } from '@e2e/playwright/storageStates'
import {
  selectSettingsCategory,
  settingsToToml,
  tomlToSettings,
} from '@e2e/playwright/lib/settingsSupport'
import { expect, test } from '@e2e/playwright/zoo-test'

test(
  'shared SSAO and cloud rendering styles persist across reloads',
  { tag: '@web' },
  async ({ page, folderSetupFn, fs, homePage, scene }) => {
    // Web settings live in OPFS; localStorage alone cannot select the renderer.
    // Start in stream mode with SSAO on; this test toggles local mid-run, so it
    // cannot use @streamRenderer.
    await page.evaluate(() => {
      const actor = window.app.settings.actor
      actor.send({
        type: 'set.modeling.useLocalRenderer',
        data: { level: 'user', value: false },
      })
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
        snapshot.context.modeling.useLocalRenderer.current === false &&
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
        use_local_renderer: false,
      },
      app: {
        ...settings.settings?.app,
        appearance: { theme: 'light' },
      },
    }
    // WebKit reports startup fetches interrupted by a reload as CORS errors.
    // Let those requests finish before either of the setup reloads.
    await page.waitForLoadState('networkidle')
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
    await page.waitForLoadState('networkidle')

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

    const modes: (string | null)[] = []
    page.on('websocket', (socket) => {
      const url = new URL(socket.url())
      if (url.searchParams.has('video_res_width')) {
        modes.push(url.searchParams.get('post_effect'))
      }
    })
    const rendering = page.getByTestId('modeling-viewportRendering')
    const renderingOption = (value: string) =>
      rendering.locator(`input[value="${value}"]`)
    const openSettings = async () => {
      await page.getByRole('link', { name: 'Settings' }).last().click()
      await page.getByRole('radio', { name: 'User' }).click()
      await selectSettingsCategory(page, 'Modeling')
    }

    const reloadScene = async () => {
      await page.reload()
      // A reload opens a new engine connection before the viewport mounts.
      // Let that handshake finish before checking the onboarding controls.
      await scene.connectionEstablished()
      await scene.settled()
    }

    await homePage.openProject('viewport-rendering')
    await scene.settled()
    expect(modes).toEqual(['ssao'])
    const backgroundPoint = { x: 0.9, y: 0.3 }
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
    const ssao = page.locator('input[name="modeling-enableSSAO"]')
    const toggleSSAO = () => page.locator('label').filter({ has: ssao }).click()
    await expect(ssao).toBeChecked()

    for (const mode of ['phosphor', 'retrocad']) {
      const connectionCount = modes.length
      await scene.waitForExecutionDoneAfter(async () => {
        await renderingOption(mode).check()
        await expect(ssao).toBeChecked()
        await expect(ssao).toBeDisabled()
        await page.getByTestId('settings-close-button').click()
      })
      await scene.settled()
      expect(modes.slice(connectionCount)).toEqual([mode])
      await scene.expectPixelColor([0, 0, 0], backgroundPoint, 10, {
        format: 'ratio',
      })
      await expect(page.locator('.cm-lint-marker-error')).toHaveCount(0)
      await openSettings()
      await expect(renderingOption(mode)).toBeChecked()

      await scene.waitForExecutionDoneAfter(async () => {
        await renderingOption('default').check()
        await expect(ssao).toBeEnabled()
        await page.getByTestId('settings-close-button').click()
      })
      await scene.settled()
      expect(modes.slice(connectionCount)).toEqual([mode, 'ssao'])
      await scene.expectPixelColor([249, 249, 249], backgroundPoint, 10, {
        format: 'ratio',
      })
      await openSettings()
      await expect(ssao).toBeChecked()
    }
    await scene.waitForExecutionDoneAfter(async () => {
      await renderingOption('retrocad').check()
      await page.getByTestId('settings-close-button').click()
    })
    await scene.settled()
    await openSettings()
    await expect(ssao).toBeChecked()
    await expect(ssao).toBeDisabled()

    const search = page.getByPlaceholder(/^Search settings/)
    await search.fill('Rendering style')
    await expect(
      page.getByRole('option', { name: /Rendering style/ })
    ).toBeVisible()
    await search.press('Escape')
    await search.fill('')
    const connectionCount = modes.length
    const localRenderer = page.locator(
      'input[name="modeling-useLocalRenderer"]'
    )
    await page.locator('label').filter({ has: localRenderer }).click()
    await expect(localRenderer).toBeChecked()
    // Both renderers draw the rendering styles, so the choice carries over.
    await expect(rendering).toHaveValue('retrocad')
    await expect(ssao).toBeChecked()
    await expect(ssao).toBeDisabled()
    await page.waitForFunction(() =>
      window.app.settings.actor.getSnapshot().matches('idle')
    )
    const geometryOnly = () =>
      scene.streamWrapper.evaluate(
        (element) => element.playwrightScene?.machineInput?.manager.geometryOnly
      )
    await expect.poll(geometryOnly).toBe(true)
    expect(modes.slice(connectionCount)).toEqual([null])
    await page.getByTestId('settings-close-button').click()

    await reloadScene()
    await expect.poll(geometryOnly).toBe(true)
    // The local renderer draws Retro CAD on black too.
    await scene.expectPixelColor([0, 0, 0], backgroundPoint, 10, {
      format: 'ratio',
    })
    await openSettings()
    const localConnectionCount = modes.length
    await rendering.selectOption('default')
    await expect(ssao).toBeChecked()
    await expect(ssao).toBeEnabled()
    await toggleSSAO()
    await expect(ssao).not.toBeChecked()
    await page.waitForFunction(() =>
      window.app.settings.actor.getSnapshot().matches('idle')
    )
    // Changing the style in local rendering needs no new engine session.
    expect(modes).toHaveLength(localConnectionCount)
    await page.getByTestId('settings-close-button').click()
    await reloadScene()
    await openSettings()
    await expect(ssao).not.toBeChecked()
    await rendering.selectOption('retrocad')
    await page.locator('label').filter({ has: localRenderer }).click()
    await expect(localRenderer).not.toBeChecked()
    await expect(renderingOption('retrocad')).toBeChecked()
    await expect(ssao).not.toBeChecked()
    await expect(ssao).toBeDisabled()
    await page.waitForFunction(() =>
      window.app.settings.actor.getSnapshot().matches('idle')
    )
    await expect.poll(geometryOnly).toBe(false)
    // The open Settings dialog hides the sketch toolbar from accessibility queries.
    await page.getByTestId('settings-close-button').click()
    await scene.settled()

    modes.length = 0
    await reloadScene()
    expect(modes).toEqual(['retrocad'])
    await scene.expectPixelColor([0, 0, 0], backgroundPoint, 10, {
      format: 'ratio',
    })
    await openSettings()
    await expect(renderingOption('retrocad')).toBeChecked()
    await expect(ssao).not.toBeChecked()
    await page.getByRole('radio', { name: 'This project' }).click()
    await selectSettingsCategory(page, 'Modeling')
    await expect(rendering).toHaveCount(0)
    await expect(ssao).toHaveCount(0)
    await page.getByRole('radio', { name: 'User' }).click()
    await selectSettingsCategory(page, 'Modeling')

    await scene.waitForExecutionDoneAfter(async () => {
      await renderingOption('default').check()
      await page.getByTestId('settings-close-button').click()
    })
    await scene.settled()
    await expect.poll(() => modes.at(-1)).toBe('noeffect')
    await expect(page.locator('.cm-lint-marker-error')).toHaveCount(0)
    await scene.expectPixelColor([249, 249, 249], backgroundPoint, 10, {
      format: 'ratio',
    })
    await openSettings()
    await expect(renderingOption('default')).toBeChecked()
    await expect(ssao).toBeEnabled()
    await expect(ssao).not.toBeChecked()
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

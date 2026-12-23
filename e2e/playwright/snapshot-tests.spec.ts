import { join } from 'node:path'
import type { Fixtures } from '@e2e/playwright/fixtures/fixtureSetup'
import { PLAYWRIGHT_LAYOUT_SETTINGS } from '@e2e/playwright/lib/appSetup'
import { settingsToToml } from '@e2e/playwright/lib/settingsSupport'
import { expect, test } from '@e2e/playwright/zoo-test'
import type { Page } from '@playwright/test'
import { Themes } from '@src/lib/theme'

const SCREENSHOT_SIZE = { width: 1200, height: 900 }

function screenshotName(step: number, name: string, mode: Themes) {
  return `${String(step).padStart(2, '0')}-${name}-${mode}.png`
}

const screenshotMasks = (page: Page) => [
  page.getByTestId(/network-toggle/),
  page.getByTestId('user-sidebar-toggle').locator('.avatar'),
  page.getByTestId('engine-executing-status').locator('> span'),
]

const screenshotOptions = (page: Page) => ({
  maxDiffPixels: 100,
  mask: screenshotMasks(page),
  stylePath: join(__dirname, 'snapshot-tests.css'),
})

async function waitForThemeApplied(page: Page, mode: Themes) {
  const expectDark = mode === Themes.Dark
  await expect
    .poll(async () =>
      page.locator('body').evaluate((el) => el.classList.contains('dark'))
    )
    .toBe(expectDark)
}

test(
  'Create a sketch in a new project: light theme',
  { tag: '@snapshot' },
  runTestForTheme(Themes.Light)
)

test(
  'Create a sketch in a new project: dark theme',
  { tag: '@snapshot' },
  runTestForTheme(Themes.Dark)
)

type SnapshotTestContext = Pick<
  Fixtures,
  | 'cmdBar'
  | 'editor'
  | 'toolbar'
  | 'scene'
  | 'fs'
  | 'folderSetupFn'
  | 'homePage'
> & { page: Page }

function runTestForTheme(mode: Themes) {
  return async ({
    page,
    homePage,
    scene,
    toolbar,
    editor,
    fs,
    folderSetupFn,
  }: SnapshotTestContext) => {
    const tomlStr = settingsToToml({
      settings: {
        ...PLAYWRIGHT_LAYOUT_SETTINGS,
        modeling: { use_local_renderer: true },
        app: {
          appearance: {
            theme: mode,
          },
        },
      },
    })

    // The snapshots show the Share button and unlimited credits.
    await page.route('**/user/org', (route) =>
      route.fulfill({
        json: {
          id: '12902000-0000-4000-8000-000000000091',
          name: 'Sketch team',
        },
      })
    )
    await page.route('**/user/payment/balance**', (route) =>
      route.fulfill({ json: { amount_due_after_credits: 0 } })
    )
    await page.route('**/user/payment/subscriptions', (route) =>
      route.fulfill({
        json: {
          modeling_app: {
            name: 'team',
            zoo_tools_included: ['modeling_app'],
            endpoints_included: ['ml'],
          },
        },
      })
    )

    await folderSetupFn(async () => {
      const userDir = await fs.join(
        await fs.getPath('appData'),
        'dev.zoo.modeling-app-local'
      )
      await fs.mkdir(userDir, { recursive: true })
      const userSettingsPath = await fs.resolve(userDir, 'settings.toml')
      await fs.writeFile(userSettingsPath, new TextEncoder().encode(tomlStr))
    })

    const [rectCorner1] = scene.makeMouseHelpers(0.24, 0.28, {
      format: 'ratio',
    })
    const [rectCorner2] = scene.makeMouseHelpers(0.82, 0.52, {
      format: 'ratio',
    })

    await page.setViewportSize(SCREENSHOT_SIZE)
    await homePage.createAndGoToProject('demo-project')
    await scene.settled()
    await waitForThemeApplied(page, mode)
    let step = 1

    await test.step('Create a project', async () => {
      await toolbar.openFeatureTreePane()
      await editor.openPane()

      // Start Sketch can enable before the local renderer finishes its initial camera fit.
      // The planes overlap here after framing, but the first frame shows background.
      await scene.expectPixelColor(
        mode === Themes.Dark ? [63, 66, 61] : [223, 224, 223],
        { x: 0.36, y: 0.5 },
        10,
        { format: 'ratio' }
      )

      await expect(page).toHaveScreenshot(
        screenshotName(step++, 'project-created', mode),
        screenshotOptions(page)
      )
    })

    await test.step('Start a sketch', async () => {
      await toolbar.startSketchOnDefaultPlane('Front plane')

      await expect(page).toHaveScreenshot(
        screenshotName(step++, 'sketch-started', mode),
        screenshotOptions(page)
      )
    })

    await test.step('Draw a rectangle', async () => {
      await toolbar.rectangleBtn.click()
      await rectCorner1()
      await rectCorner2()
      await expect
        .poll(async () => {
          const code = await editor.getCurrentCode()
          return (code.match(/\bline\(/g) ?? []).length
        })
        .toBe(4)

      await expect(page).toHaveScreenshot(
        screenshotName(step++, 'sketch-drawn', mode),
        screenshotOptions(page)
      )
    })

    await test.step('Exit the sketch', async () => {
      await toolbar.exitSketchBtn.click()
      await expect(toolbar.startSketchBtn).not.toBeDisabled()
      await scene.settled()
      await toolbar.extrudeButton.hover()
      await expect(
        page
          .getByRole('tooltip')
          .filter({ hasText: 'Extrude' })
          .getByRole('link', { name: 'Open KCL docs' })
      ).toBeVisible()

      await expect(page).toHaveScreenshot(
        screenshotName(step++, 'sketch-exited', mode),
        screenshotOptions(page)
      )
    })
  }
}

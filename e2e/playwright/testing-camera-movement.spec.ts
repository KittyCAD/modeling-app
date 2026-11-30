import type { SceneFixture } from '@e2e/playwright/fixtures/sceneFixture'

import { getUtils } from '@e2e/playwright/test-utils'
import { expect, test } from '@e2e/playwright/zoo-test'
import type { Page } from '@playwright/test'

test.use({ useTestSettings: true })

test.describe('Testing Camera Movement', { tag: '@web' }, () => {
  /**
   * hack that we're implemented our own retry instead of using retries built into playwright.
   * however each of these camera drags can be flaky, because of udp
   * and so putting them together means only one needs to fail to make this test extra flaky.
   * this way we can retry within the test
   * We could break them out into separate tests, but the longest past of the test is waiting
   * for the stream to start, so it can be good to bundle related things together.
   */
  const bakeInRetries = async ({
    mouseActions,
    afterPosition,
    beforePosition,
    retryCount = 0,
    page,
    scene,
  }: {
    mouseActions: () => Promise<void>
    beforePosition: [number, number, number]
    afterPosition: [number, number, number]
    retryCount?: number
    page: Page
    scene: SceneFixture
  }) => {
    const acceptableCamError = 5
    const setCameraPosition = () =>
      scene.moveCameraTo(
        { x: beforePosition[0], y: beforePosition[1], z: beforePosition[2] },
        undefined,
        { waitForImageChange: false }
      )

    await test.step('Set up initial camera position', setCameraPosition)

    await test.step('Do actions and wait for camera values', async () => {
      await mouseActions()
    })

    const { position: vals } = await scene.getCameraInfo()
    const errors = vals.map((v, i) => Math.abs(Number(v) - afterPosition[i]))
    let shouldRetry = false

    if (errors.some((e) => e > acceptableCamError)) {
      if (retryCount > 2) {
        const keys = ['x', 'y', 'z']
        keys.forEach((key, i) =>
          console.log(key, {
            expected: afterPosition[i],
            received: vals[i],
            error: errors[i],
          })
        )

        throw new Error(
          `Camera position not as expected. Expected: ${JSON.stringify(afterPosition)}, received ${JSON.stringify(vals)}`,
          {
            cause: {
              vals,
              errors,
            },
          }
        )
      }
      shouldRetry = true
    }
    if (shouldRetry) {
      await bakeInRetries({
        mouseActions,
        afterPosition: afterPosition,
        beforePosition: beforePosition,
        retryCount: retryCount + 1,
        page,
        scene,
      })
    }
  }

  test(
    'Keeps a recorded camera drag when switching presets',
    { tag: '@localRenderer' },
    async ({ page, homePage, scene }) => {
      await homePage.goToModelingScene()
      await scene.settled()
      await page.keyboard.press('ControlOrMeta+Shift+,')
      const keybindings = page.getByRole('radio', { name: 'Keybindings' })
      await keybindings.click()

      const row = (title: string) =>
        page.getByRole('row').filter({
          has: page.getByRole('heading', { name: title, exact: true }),
        })
      const pan = row('Pan')
      await pan.getByRole('button', { name: /Middle drag/ }).click()
      const recorder = pan.getByRole('button', {
        name: 'Drag here with any modifiers',
      })
      const bounds = await recorder.boundingBox()
      if (!bounds) throw new Error('Camera drag recorder is hidden')
      const x = bounds.x + bounds.width / 2
      const y = bounds.y + bounds.height / 2
      await page.mouse.move(x, y)
      await page.keyboard.down('Alt')
      try {
        await page.mouse.down({ button: 'right' })
        await page.mouse.move(x + 30, y)
        await page.mouse.up({ button: 'right' })
      } finally {
        await page.keyboard.up('Alt')
      }
      await pan.getByRole('button', { name: 'Save keybinding' }).click()
      await expect(pan.getByText('User override')).toBeVisible()

      await page.getByRole('radio', { name: /\bUser$/ }).click()
      await page.locator('#camera-controls').selectOption('AutoCAD')
      await keybindings.click()
      await expect(pan.locator('kbd')).toHaveText('Alt+Right drag')
      await expect(row('Orbit').locator('kbd')).toHaveText('Shift+Middle drag')
      await pan.getByRole('button', { name: 'Reset to preset' }).click()
      await expect(pan.locator('kbd')).toHaveText('Middle drag')
      await expect(
        page.getByRole('button', { name: 'Reset camera bindings' })
      ).toBeDisabled()
    }
  )

  test('Can pan and zoom camera reliably', async ({
    page,
    homePage,
    scene,
  }) => {
    const u = await getUtils(page)
    const camInitialPosition: [number, number, number] = [0, 85, 85]

    await homePage.goToModelingScene()
    await scene.settled()

    await u.closeKclCodePanel()

    await test.step('Pan', async () => {
      await bakeInRetries({
        mouseActions: async () => {
          const dragStart = await scene.convertPagePositionToStream(600, 200)
          const dragEnd = await scene.convertPagePositionToStream(700, 200)
          await page.keyboard.down('Shift')
          await page.mouse.move(dragStart.x, dragStart.y)
          await page.mouse.down({ button: 'right' })
          // Gotcha: remove steps:2 from this 700,200 mouse move. This bricked the test on local host engine.
          await page.mouse.move(dragEnd.x, dragEnd.y)
          await scene.waitForCameraDrag('start')
          await page.mouse.up({ button: 'right' })
          await page.keyboard.up('Shift')
          await scene.waitForCameraDrag('end')
        },
        afterPosition: [19, 85, 85],
        beforePosition: camInitialPosition,
        page,
        scene,
      })
    })

    await test.step('Zoom with click and drag', async () => {
      await bakeInRetries({
        mouseActions: async () => {
          const dragStart = await scene.convertPagePositionToStream(700, 400)
          const dragEnd = await scene.convertPagePositionToStream(700, 300)
          await page.keyboard.down('Control')
          await page.mouse.move(dragStart.x, dragStart.y)
          await page.mouse.down({ button: 'right' })
          await page.mouse.move(dragEnd.x, dragEnd.y)
          await scene.waitForCameraDrag('start')
          await page.mouse.up({ button: 'right' })
          await page.keyboard.up('Control')
        },
        afterPosition: [0, 118, 118],
        beforePosition: camInitialPosition,
        page,
        scene,
      })
    })

    await test.step('Zoom with scrollwheel', async () => {
      // Wheel zoom scales by pixel ratio; the browser projects use different ratios.
      const pixelRatio = await page.evaluate(() => window.devicePixelRatio)
      const expectedDistance = 85 * (1 - 0.5 / pixelRatio)
      await bakeInRetries({
        mouseActions: async () => {
          const scrollPos = await scene.convertPagePositionToStream(700, 400)
          await page.mouse.move(scrollPos.x, scrollPos.y)
          await page.mouse.wheel(0, -150)
        },
        afterPosition: [0, expectedDistance, expectedDistance],
        beforePosition: camInitialPosition,
        page,
        scene,
      })
    })
  })

  test('Can orbit camera reliably', async ({
    page,
    homePage,
    scene,
    cmdBar,
  }) => {
    const u = await getUtils(page)
    const initialCamPosition: [number, number, number] = [0, 85, 85]

    await homePage.goToModelingScene()
    // this turns on the debug pane setting as well
    await scene.settled()

    await u.closeKclCodePanel()

    await test.step('Test orbit with spherical mode', async () => {
      await bakeInRetries({
        mouseActions: async () => {
          const moveOne = await scene.convertPagePositionToStream(700, 200)
          await page.mouse.move(moveOne.x, moveOne.y)
          await page.mouse.down({ button: 'right' })
          await page.waitForTimeout(100)

          const appLogoBBox = await page.getByTestId('app-logo').boundingBox()
          expect(appLogoBBox).not.toBeNull()
          if (!appLogoBBox) throw new Error('app logo not found')
          await page.mouse.move(
            appLogoBBox.x + appLogoBBox.width / 2,
            appLogoBBox.y + appLogoBBox.height / 2
          )
          await page.waitForTimeout(100)
          const moveTwo = await scene.convertPagePositionToStream(600, 303)
          await page.mouse.move(moveTwo.x, moveTwo.y)
          await page.waitForTimeout(100)
          await page.mouse.up({ button: 'right' })
        },
        afterPosition: [-4, 10.5, 120],
        beforePosition: initialCamPosition,
        page,
        scene,
      })
    })

    await test.step('Test orbit with trackball mode', async () => {
      await test.step('Set orbitMode to trackball', async () => {
        await cmdBar.openCmdBar()
        await cmdBar.selectOption({ name: 'camera orbit' }).click()
        await cmdBar.selectOption({ name: 'trackball' }).click()
        await expect(
          page.getByText(`camera orbit to "trackball"`)
        ).toBeVisible()
      })

      await bakeInRetries({
        mouseActions: async () => {
          const moveOne = await scene.convertPagePositionToStream(700, 200)
          await page.mouse.move(moveOne.x, moveOne.y)
          await page.mouse.down({ button: 'right' })
          await page.waitForTimeout(100)

          const appLogoBBox = await page.getByTestId('app-logo').boundingBox()
          expect(appLogoBBox).not.toBeNull()
          if (!appLogoBBox) {
            throw new Error('app logo not found')
          }
          await page.mouse.move(
            appLogoBBox.x + appLogoBBox.width / 2,
            appLogoBBox.y + appLogoBBox.height / 2
          )
          await page.waitForTimeout(100)
          const moveTwo = await scene.convertPagePositionToStream(600, 303)
          await page.mouse.move(moveTwo.x, moveTwo.y)
          await page.waitForTimeout(100)
          await page.mouse.up({ button: 'right' })
        },
        // afterPosition: [1.14, 9.49, 119.83], // value on macOS
        afterPosition: [-12.78, 14.54, 118.64], // value on Linux
        beforePosition: initialCamPosition,
        page,
        scene,
      })
    })
  })

  test(
    'Right-click opens context menu when not dragged',
    { tag: '@web' },
    async ({ homePage, page }) => {
      const u = await getUtils(page)

      await page.setBodyDimensions({ width: 1000, height: 500 })
      await homePage.goToModelingScene()
      await u.waitForPageLoad()

      await test.step(`The menu should not show if we drag the mouse`, async () => {
        await page.mouse.move(900, 200)
        await page.mouse.down({ button: 'right' })
        await page.mouse.move(900, 300)
        await page.mouse.up({ button: 'right' })

        await expect(page.getByTestId('view-controls-menu')).not.toBeVisible()
      })

      await test.step(`The menu should show if we don't drag the mouse`, async () => {
        await page.mouse.move(900, 200)
        await page.mouse.down({ button: 'right' })
        await page.mouse.up({ button: 'right' })

        await expect(page.getByTestId('view-controls-menu')).toBeVisible()
        await expect(page.getByTestId('view-controls-menu')).toBeInViewport({
          ratio: 1,
        })
        await page
          .getByTestId('view-controls-menu')
          .getByRole('button', { name: 'Zoom to fit' })
          .click()
        await expect(page.getByTestId('view-controls-menu')).not.toBeVisible()
      })
    }
  )
})

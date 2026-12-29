import { TEST_CODE_GIZMO } from '@e2e/playwright/storageStates'
import { expect, test } from '@e2e/playwright/zoo-test'
import type { Locator } from '@playwright/test'
import { PNG } from 'pngjs'

// Local camera changes can leave the gizmo between orientations. Locate its
// visible coloured axis head, reflecting through the origin for negative axes,
// so the click follows the control while the expected camera pose stays fixed.
// TODO: After https://github.com/KittyCAD/modeling-app/pull/14856 lands,
// verify fixed-position clicks and remove this helper and the PNG import.
async function localAxisPosition(
  gizmo: Locator,
  axis: 'x' | 'y' | 'z',
  negative: boolean
) {
  const image = PNG.sync.read(await gizmo.screenshot({ scale: 'css' }))
  const center = { x: image.width / 2, y: image.height / 2 }
  const pixels: { x: number; y: number }[] = []
  for (let y = 0; y < image.height; y++) {
    for (let x = 0; x < image.width; x++) {
      const i = (y * image.width + x) * 4
      const [r, g, b] = image.data.subarray(i, i + 3)
      // Axis heads are filled; exclude their thin stems near the origin.
      const isHead =
        axis === 'x'
          ? r > 220 && g < 150 && b < 150
          : axis === 'y'
            ? g > 200 && r < 150 && b < 150
            : b > 210 && r < 150 && g < 180
      if (
        isHead &&
        Math.hypot(x - center.x, y - center.y) > image.width * 0.2
      ) {
        pixels.push({ x, y })
      }
    }
  }
  expect(
    pixels.length,
    `the positive ${axis.toUpperCase()} gizmo head must be visible`
  ).toBeGreaterThan(0)
  const positive = {
    x: pixels.reduce((sum, point) => sum + point.x, 0) / pixels.length,
    y: pixels.reduce((sum, point) => sum + point.y, 0) / pixels.length,
  }
  return negative
    ? { x: center.x * 2 - positive.x, y: center.y * 2 - positive.y }
    : positive
}

test.use({ useTestSettings: true })

test.describe('Testing Gizmo', { tag: '@web' }, () => {
  const cases = [
    {
      testDescription: 'top view',
      axis: 'z',
      negative: false,
      expectedCameraPosition: { x: 800, y: -152, z: 4886.02 },
      expectedCameraTarget: { x: 800, y: -152, z: 26 },
    },
    {
      testDescription: 'bottom view',
      axis: 'z',
      negative: true,
      expectedCameraPosition: { x: 800, y: -152, z: -4834.02 },
      expectedCameraTarget: { x: 800, y: -152, z: 26 },
    },
    {
      testDescription: 'right view',
      axis: 'x',
      negative: false,
      expectedCameraPosition: { x: 5660.02, y: -152, z: 26 },
      expectedCameraTarget: { x: 800, y: -152, z: 26 },
    },
    {
      testDescription: 'left view',
      axis: 'x',
      negative: true,
      expectedCameraPosition: { x: -4060.02, y: -152, z: 26 },
      expectedCameraTarget: { x: 800, y: -152, z: 26 },
    },
    {
      testDescription: 'back view',
      axis: 'y',
      negative: false,
      expectedCameraPosition: { x: 800, y: 4708.02, z: 26 },
      expectedCameraTarget: { x: 800, y: -152, z: 26 },
    },
    {
      testDescription: 'front view',
      axis: 'y',
      negative: true,
      expectedCameraPosition: { x: 800, y: -5012.02, z: 26 },
      expectedCameraTarget: { x: 800, y: -152, z: 26 },
    },
  ] as const

  for (const {
    testDescription,
    axis,
    negative,
    expectedCameraPosition,
    expectedCameraTarget,
  } of cases) {
    test(`check ${testDescription}`, async ({
      page,
      homePage,
      scene,
      editor,
    }) => {
      await page.setBodyDimensions({ width: 1000, height: 500 })

      await homePage.goToModelingScene()
      await scene.waitForExecutionDoneAfter(() =>
        editor.replaceCode('', TEST_CODE_GIZMO)
      )
      await scene.waitForSketchButtonEnabled()

      await scene.waitForModelReady()
      await scene.moveCameraTo(
        { x: 3000, y: 3000, z: 3000 },
        { x: 800, y: -152, z: 26 }
      )
      await expect
        .poll(() => scene.getCameraInfo())
        .toEqual({
          position: [3000, 3000, 3000],
          target: [800, -152, 26],
        })

      const gizmo = page.locator('[aria-label*=gizmo]')
      await expect(gizmo).toBeVisible()
      const clickTarget = gizmo.locator('canvas')
      let clickPosition = { x: 0, y: 0 }
      await expect(async () => {
        clickPosition = await localAxisPosition(clickTarget, axis, negative)
      }).toPass({ timeout: 5_000 })
      await clickTarget.hover({ position: clickPosition })
      await clickTarget.click({ position: clickPosition })
      await expect(
        page.getByTestId('stream').locator('canvas[tabindex="0"]')
      ).toBeFocused()
      await page.mouse.move(0, 0)

      await expect
        .poll(() => scene.getCameraInfo())
        .toEqual({
          position: Object.values(expectedCameraPosition),
          target: Object.values(expectedCameraTarget),
        })
    })
  }

  test('Context menu and popover menu', async ({
    page,
    homePage,
    scene,
    editor,
  }) => {
    const testCase = {
      testDescription: 'Right view',
      expectedCameraPosition: { x: 5660.02, y: -152, z: 26 },
      expectedCameraTarget: { x: 800, y: -152, z: 26 },
    }

    // Test prelude taken from the above test

    await page.setBodyDimensions({ width: 1000, height: 500 })

    await homePage.goToModelingScene()
    await scene.waitForExecutionDoneAfter(() =>
      editor.replaceCode('', TEST_CODE_GIZMO)
    )
    await scene.moveCameraTo(
      { x: 3000, y: 3000, z: 3000 },
      { x: 800, y: -152, z: 26 }
    )

    // Now find and select the correct
    // view from the context menu
    const gizmo = page.locator('[aria-label*=gizmo]')
    const viewport = page.getByTestId('stream').locator('canvas[tabindex="0"]')
    await gizmo.click({ button: 'right' })
    const buttonToTest = page.getByRole('button', {
      name: testCase.testDescription,
    })
    await expect(buttonToTest).toBeVisible()
    await buttonToTest.click()
    await expect(viewport).toBeFocused()

    await expect
      .poll(() => scene.getCameraInfo())
      .toEqual({
        position: Object.values(testCase.expectedCameraPosition),
        target: Object.values(testCase.expectedCameraTarget),
      })
    // Now test the popover menu.
    // It has the same click handlers, so we can just
    // test that it opens and contains the same content.
    const gizmoPopoverButton = page.getByRole('button', {
      name: 'view settings',
    })
    await expect(gizmoPopoverButton).toBeVisible()
    await gizmoPopoverButton.click()
    await expect(buttonToTest).toBeVisible()

    await page.getByRole('button', { name: 'Use cube gizmo' }).click()
    await viewport.focus()
    await gizmo.locator('canvas').click({ button: 'right' })
    await buttonToTest.click()
    await expect(viewport).toBeFocused()
  })
})

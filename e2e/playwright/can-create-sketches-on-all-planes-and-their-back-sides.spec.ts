import type { Page } from '@playwright/test'

import type { EditorFixture } from '@e2e/playwright/fixtures/editorFixture'
import type { HomePageFixture } from '@e2e/playwright/fixtures/homePageFixture'
import type { SceneFixture } from '@e2e/playwright/fixtures/sceneFixture'
import type { ToolbarFixture } from '@e2e/playwright/fixtures/toolbarFixture'
import { escapeRegExp } from '@e2e/playwright/lib/textAssertions'
import { expect, test } from '@e2e/playwright/zoo-test'

test.use({ useTestSettings: true })

test.describe(
  'Can create sketches on all planes and their back sides',
  { tag: '@web' },
  () => {
    const sketchOnPlaneAndBackSideTest = async (
      page: Page,
      homePage: HomePageFixture,
      scene: SceneFixture,
      toolbar: ToolbarFixture,
      editor: EditorFixture,
      plane: string,
      clickCoords: { x: number; y: number }
    ) => {
      await page.setBodyDimensions({ width: 1200, height: 500 })

      await homePage.goToModelingScene()
      await scene.settled()
      const local = await page.evaluate(
        () => window.engineCommandManager.geometryOnly
      )
      // The local planes overlap at this probe and use different materials.
      const defaultPlanesColor: [number, number, number] = local
        ? [63, 33, 66]
        : [46, 36, 34]
      await scene.expectPixelColor(defaultPlanesColor, { x: 700, y: 300 }, 15)

      const coord =
        plane === '-XY' || plane === '-YZ' || plane === 'XZ' ? -100 : 100

      const code = `@settings(defaultLengthUnit = in, kclVersion = 3.0)sketch001 = sketch(on = ${plane}) {}`
      await test.step(`Sketch on the ${plane} plane using the camera fixture to orient`, async () => {
        await toolbar.startSketchBtn.click()

        await scene.moveCameraTo(
          { x: coord, y: coord, z: coord },
          { x: 0, y: 0, z: 0 }
        )

        if (local) {
          await expect
            .poll(async () => (await scene.getCameraInfo()).position)
            .toEqual([coord, coord, coord])
        }

        const resolvedCoords = await scene.convertPagePositionToStream(
          clickCoords.x,
          clickCoords.y
        )
        await page.mouse.click(resolvedCoords.x, resolvedCoords.y)
        await page.waitForTimeout(600) // wait for animation
      })

      await editor.expectEditor.toContain(code)
    }

    const planeConfigs = [
      {
        plane: 'XY',
        coords: { x: 600, y: 388 },
        description: 'red plane',
      },
      {
        plane: 'YZ',
        coords: { x: 700, y: 250 },
        description: 'green plane',
      },
      {
        plane: 'XZ',
        coords: { x: 684, y: 427 },
        description: 'blue plane',
      },
      {
        plane: '-XY',
        coords: { x: 600, y: 118 },
        description: 'back of red plane',
      },
      {
        plane: '-YZ',
        coords: { x: 700, y: 219 },
        description: 'back of green plane',
      },
      {
        plane: '-XZ',
        coords: { x: 560, y: 150 },
        description: 'back of blue plane',
      },
    ]

    for (const streamRenderer of [false, true]) {
      for (const config of planeConfigs) {
        test(`${config.plane}${streamRenderer ? ' @streamRenderer' : ''}`, async ({
          page,
          homePage,
          scene,
          toolbar,
          editor,
        }) => {
          await sketchOnPlaneAndBackSideTest(
            page,
            homePage,
            scene,
            toolbar,
            editor,
            config.plane,
            config.coords
          )
        })
      }
    }
  }
)
test.describe(
  'Can create sketches on offset planes and their back sides',
  { tag: '@web' },
  () => {
    const sketchOnPlaneAndBackSideTest = async (
      page: Page,
      homePage: HomePageFixture,
      scene: SceneFixture,
      toolbar: ToolbarFixture,
      editor: EditorFixture,
      plane: string,
      clickCoords: { x: number; y: number }
    ) => {
      const initialCode = `@settings(defaultLengthUnit = in, kclVersion = 2.0)
xyPlane = offsetPlane(XY, offset = 0.05)
xzPlane = offsetPlane(XZ, offset = 0.05)
yzPlane = offsetPlane(YZ, offset = 0.05)
`
      await page.setBodyDimensions({ width: 1200, height: 500 })
      await homePage.goToModelingScene()
      await scene.settled()
      await scene.waitForExecutionDoneAfter(() =>
        editor.replaceCode('', initialCode)
      )

      const coord =
        plane === '-XY' || plane === '-YZ' || plane === 'XZ' ? -100 : 100

      const prefix = plane.length === 3 ? '-' : ''
      const planeName = plane
        .slice(plane.length === 3 ? 1 : 0)
        .toLocaleLowerCase()

      const planeRef = `${prefix}${planeName}Plane`

      await test.step(`Sketch on the ${plane} plane using the camera fixture to orient`, async () => {
        await toolbar.startSketchBtn.click()

        await scene.moveCameraTo(
          { x: coord, y: coord, z: coord },
          { x: 0, y: 0, z: 0 }
        )

        // TODO: can we remove these feature tree checks? They seem out of place.
        await toolbar.openFeatureTreePane()
        await toolbar
          .getDefaultPlaneVisibilityButton('XY')
          .locator('..')
          .hover()
        await toolbar.getDefaultPlaneVisibilityButton('XY').click()
        await toolbar
          .getDefaultPlaneVisibilityButton('XZ')
          .locator('..')
          .hover()
        await toolbar.getDefaultPlaneVisibilityButton('XZ').click()
        await toolbar
          .getDefaultPlaneVisibilityButton('YZ')
          .locator('..')
          .hover()
        await toolbar.getDefaultPlaneVisibilityButton('YZ').click()
        await expect(
          toolbar
            .getDefaultPlaneVisibilityButton('YZ')
            .locator('[aria-label="eye crossed out"]')
        ).toBeVisible()

        const resolvedCoords = await scene.convertPagePositionToStream(
          clickCoords.x,
          clickCoords.y
        )
        await page.mouse.click(resolvedCoords.x, resolvedCoords.y)
        await page.waitForTimeout(600) // wait for animation

        await expect(toolbar.exitSketchBtn).toBeVisible()

        if ((await toolbar.lineBtn.getAttribute('aria-pressed')) !== 'true') {
          await toolbar.lineBtn.click()
        }
        await expect(toolbar.lineBtn).toHaveAttribute('aria-pressed', 'true')
      })

      await expect(editor.codeContent).toContainText(
        new RegExp(
          `sketch001 = startSketchOn\\(${escapeRegExp(planeRef)}\\)|sketch001 = sketch\\(on = ${escapeRegExp(planeRef)}\\)`
        )
      )

      const lineStart = await scene.convertPagePositionToStream(707, 393)
      const lineEnd = await scene.convertPagePositionToStream(740, 360)
      await page.mouse.click(lineStart.x, lineStart.y)
      await page.mouse.click(lineEnd.x, lineEnd.y)
      await expect(editor.codeContent).toContainText(/line\(/)
    }

    const planeConfigs = [
      {
        plane: 'XY',
        coords: { x: 600, y: 388 },
        description: 'red plane',
      },
      {
        plane: 'YZ',
        coords: { x: 700, y: 250 },
        description: 'green plane',
      },
      {
        plane: 'XZ',
        coords: { x: 684, y: 427 },
        description: 'blue plane',
      },
      // TODO: figure out what we do with negative planes in sketch solve
      // {
      //   plane: '-XY',
      //   coords: { x: 600, y: 118 },
      //   description: 'back of red plane',
      // },
      // {
      //   plane: '-YZ',
      //   coords: { x: 700, y: 219 },
      //   description: 'back of green plane',
      // },
      // {
      //   plane: '-XZ',
      //   coords: { x: 560, y: 150 },
      //   description: 'back of blue plane',
      // },
    ]

    for (const streamRenderer of [false, true]) {
      for (const config of planeConfigs) {
        test(`${config.plane}${streamRenderer ? ' @streamRenderer' : ''}`, async ({
          page,
          homePage,
          scene,
          toolbar,
          editor,
        }) => {
          await sketchOnPlaneAndBackSideTest(
            page,
            homePage,
            scene,
            toolbar,
            editor,
            config.plane,
            config.coords
          )
        })
      }
    }
  }
)

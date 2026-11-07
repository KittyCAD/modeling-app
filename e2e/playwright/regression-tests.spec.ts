import type { CmdBarFixture } from '@e2e/playwright/fixtures/cmdBarFixture'
import { TEST_CODE_TRIGGER_ENGINE_EXPORT_ERROR } from '@e2e/playwright/storageStates'
import type { TestColor } from '@e2e/playwright/lib/imageAssertions'
import { executorInputPath } from '@e2e/playwright/lib/testPaths'
import { TEST_COLORS } from '@e2e/playwright/lib/imageAssertions'
import { expect, test } from '@e2e/playwright/zoo-test'
import type { Page } from '@playwright/test'
import { DefaultLayoutPaneID } from '@src/lib/layout/configs/default'
import fs from 'fs'
import * as fsp from 'fs/promises'
import path from 'path'

const bracket = fs.readFileSync(
  path.resolve('public', 'kcl-samples', 'bracket', 'main.kcl'),
  'utf8'
)

test.describe('Regression tests', { tag: '@web' }, () => {
  test('can start sketches after creating and switching KCL files', async ({
    page,
    homePage,
    toolbar,
    scene,
    editor,
    fileTree,
  }) => {
    await homePage.createAndGoToProject('sketch-file-switching')
    await toolbar.openPane(DefaultLayoutPaneID.Code)
    await toolbar.openPane(DefaultLayoutPaneID.Files)

    for (const [index, fileName] of [
      'main.kcl',
      'foo.kcl',
      'main.kcl',
    ].entries()) {
      await test.step(`Sketch in ${fileName}`, async () => {
        if (fileName === 'foo.kcl') {
          await fileTree.createFile({
            fileName,
            waitForToastToDisappear: false,
          })
        } else if (index > 0) {
          await fileTree.openFile(fileName)
        }
        await expect(page).toHaveURL(new RegExp(`${fileName}$`))
        await scene.settled()
        await scene.moveCameraTo(
          { x: 0, y: -128, z: 64 },
          { x: 0, y: 0, z: 0 },
          { waitForImageChange: false }
        )
        await toolbar.startSketchPlaneSelection()
        const [clickPlane] = await scene.makeMouseHelpersAtWorldPoint({
          x: 1,
          y: -1,
          z: 0,
        })
        await clickPlane()
        await expect
          .poll(async () => {
            const code = await editor.getCurrentCode()
            return code.match(/sketch\(on = XY\)/g)?.length ?? 0
          })
          .toBe(index === 2 ? 2 : 1)
        await toolbar.exitSketch()
      })
    }
  })
})

test.describe('Regression tests', { tag: '@desktop' }, () => {
  // bugs we found that don't fit neatly into other categories
  test(
    'user should not have to press down twice in cmdbar',
    { tag: '@localRenderer' },
    async ({ page, homePage, cmdBar, scene: sceneFixture }) => {
      // because the model has `line([0,0]..` it is valid code, but the model is invalid
      // regression test for https://github.com/KittyCAD/modeling-app/issues/3251
      // Since the bad model also found as issue with the artifact graph, which in tern blocked the editor diognostics

      await page.addInitScript(async () => {
        localStorage.setItem(
          'persistCode',
          `sketch001 = startSketchOn(XY)
  |> startProfile(at = [82.33, 238.21])
  |> angledLine(angle = 0, length = 288.63, tag = $rectangleSegmentA001)
  |> angledLine(angle = segAng(rectangleSegmentA001) - 90, length = 197.97, tag = $rectangleSegmentB001)
  |> angledLine(angle = segAng(rectangleSegmentA001), length = -segLen(rectangleSegmentA001), tag = $rectangleSegmentC001)
  |> line(endAbsolute = [profileStartX(%), profileStartY(%)])
  |> close()
extrude001 = extrude(sketch001, length = 50)
`
        )
      })

      await homePage.goToModelingScene()
      await sceneFixture.waitForSketchButtonEnabled()

      await test.step('Check arrow down works', async () => {
        await cmdBar.cmdBarOpenBtn.click()
        await cmdBar.cmdOptions
          .getByText('Export 3D model', { exact: true })
          .click()

        // press arrow down key twice
        await page.keyboard.press('ArrowDown')
        await page.waitForTimeout(100)
        await page.keyboard.press('ArrowDown')

        // STL is the third option, which makes sense for two arrow downs
        await expect(
          page.locator('[data-headlessui-state="active"]')
        ).toHaveText('STL')

        await page.keyboard.press('Escape')
        await page.keyboard.press('Escape')
        await cmdBar.expectState({ stage: 'commandBarClosed' })
      })

      await test.step('Check arrow up works', async () => {
        // theme in test is dark, which is the second option, which means we can test arrow up
        await cmdBar.cmdBarOpenBtn.click()

        await page.getByText('The overall appearance of the').click()

        await page.keyboard.press('ArrowUp')
        await page.waitForTimeout(100)

        await expect(
          page.locator('[data-headlessui-state="active"]')
        ).toHaveText('light')
      })
    }
  )
  test(
    'executes on load',
    { tag: '@localRenderer' },
    async ({ page, homePage, scene: sceneFixture }) => {
      await page.addInitScript(async () => {
        localStorage.setItem(
          'persistCode',
          `sketch001 = startSketchOn(-XZ)
  |> startProfile(at = [-6.95, 4.98])
  |> line(end = [25.1, 0.41])
  |> line(end = [0.73, -14.93])
  |> line(end = [-23.44, 0.52])`
        )
      })
      await page.setBodyDimensions({ width: 1000, height: 500 })

      await homePage.goToModelingScene()
      await sceneFixture.waitForSketchButtonEnabled()

      // expand variables section
      const variablesTabButton = page.getByTestId('variables-pane-button')
      await variablesTabButton.click()

      // can find sketch001 in the variables summary (pretty-json-container, makes sure we're not looking in the code editor)
      // sketch001 only shows up in the variables summary if it's been executed
      await page.waitForFunction(() => {
        const variablesElement = document.querySelector(
          '.pretty-json-container'
        ) as HTMLDivElement
        return variablesElement.innerHTML.includes('sketch001')
      })
      await expect(
        page.locator('.pretty-json-container >> text=sketch001')
      ).toBeVisible()
    }
  )

  test(
    're-executes',
    { tag: '@localRenderer' },
    async ({ page, homePage, scene: sceneFixture }) => {
      await page.addInitScript(async () => {
        localStorage.setItem('persistCode', `myVar = 5`)
      })
      await page.setBodyDimensions({ width: 1000, height: 500 })

      await homePage.goToModelingScene()
      await sceneFixture.waitForSketchButtonEnabled()

      const variablesTabButton = page.getByTestId('variables-pane-button')
      await variablesTabButton.click()
      // expect to see "myVar:5"
      await expect(
        // There's a double quote before the number value since the units are
        // formatted into a string.
        page.locator('.pretty-json-container >> text=myVar:"5')
      ).toBeVisible()

      // change 5 to 67
      await page.locator('#code-mirror-override').getByText('myVar').click()
      await page.keyboard.press('End')
      await page.keyboard.press('Backspace')
      await page.keyboard.type('67')

      await expect(
        page.locator('.pretty-json-container >> text=myVar:"67')
      ).toBeVisible()
    }
  )
  test(
    'ProgramMemory can be serialised',
    { tag: '@localRenderer' },
    async ({ page, homePage, scene }) => {
      // const u = await getUtils(page)
      await page.addInitScript(async () => {
        localStorage.setItem(
          'persistCode',
          `part = startSketchOn(XY)
  |> startProfile(at = [0, 0])
  |> line(end = [0, 1])
  |> line(end = [1, 0])
  |> line(end = [0, -1])
  |> close()
  |> extrude(length = 1)
  |> patternLinear3d(
        axis = [1, 0, 1],
        repetitions = 3,
        distance = 6,
      )`
        )
      })
      await page.setBodyDimensions({ width: 1000, height: 500 })

      const messages: string[] = []

      // Listen for all console events and push the message text to an array
      page.on('console', (message) => messages.push(message.text()))
      await homePage.goToModelingScene()
      await scene.connectionEstablished()

      const forbiddenMessages = ['cannot serialize tagged newtype variant']
      forbiddenMessages.forEach((forbiddenMessage) => {
        messages.forEach((message) => {
          expect(message).not.toContain(forbiddenMessage)
        })
      })
    }
  )

  test(
    'Position _ Is Out Of Range... regression test',
    { tag: '@localRenderer' },
    async ({ context, page, homePage, scene, editor: editorFixture }) => {
      // const PUR = 400 / 37.5 //pixeltoUnitRatio
      await page.setBodyDimensions({ width: 1200, height: 500 })
      await context.addInitScript(async () => {
        localStorage.setItem(
          'persistCode',
          `exampleSketch = startSketchOn(XZ)
      |> startProfile(at = [0, 0])
      |> angledLine(angle = 50, length = 45 )
      |> yLine(endAbsolute = 0)
      |> close()
      |>

    example = extrude(exampleSketch, length = 5)
    shell(exampleSketch, faces = ['end'], thickness = 0.25)`
        )
      })
      await homePage.goToModelingScene()
      await scene.connectionEstablished()

      await expect(async () => {
        // error in guter
        await expect(page.locator('.cm-lint-marker-error')).toBeVisible({
          timeout: 1_000,
        })
        await page.waitForTimeout(200)
        // expect it still to be there (sometimes it just clears for a bit?)
        await expect(page.locator('.cm-lint-marker-error')).toBeVisible({
          timeout: 1_000,
        })
      }).toPass({ timeout: 40_000, intervals: [1_000] })

      // error text on hover
      await page.hover('.cm-lint-marker-error')
      await expect(page.getByText('Unexpected token: |').first()).toBeVisible()

      // Okay execution finished, let's start editing text below the error.
      await editorFixture.codeContent.click()
      // Go to the end of the editor
      // This bug happens when there is a diagnostic in the editor and you try to
      // edit text below it.
      // Or delete a huge chunk of text and then try to edit below it.
      await page.keyboard.press('ControlOrMeta+ArrowDown')
      await page.keyboard.press('End')
      await page.keyboard.down('Shift')
      await page.keyboard.press('ArrowUp')
      await page.keyboard.press('ArrowUp')
      await page.keyboard.press('ArrowUp')
      await page.keyboard.press('ArrowUp')
      await page.keyboard.press('End')
      await page.keyboard.up('Shift')
      await page.keyboard.press('Backspace')
      await expect(page.locator('.cm-lint-marker-error')).not.toBeVisible()

      await page.keyboard.press('Enter')
      await page.keyboard.press('Enter')
      await page.keyboard.type('thing: "blah"', { delay: 100 })
      await page.keyboard.press('Enter')
      await page.keyboard.press('ArrowLeft')

      await expect(
        page.locator('.cm-content')
      ).toContainText(`exampleSketch = startSketchOn(XZ)
      |> startProfile(at = [0, 0])
      |> angledLine(angle = 50, length = 45 )
      |> yLine(endAbsolute = 0)
      |> close()

      thing: "blah"`)

      await expect(page.locator('.cm-lint-marker-error')).toBeVisible()
    }
  )

  test(
    'window resize updates should reconfigure the stream',
    { tag: ['@skipLocalEngine', '@streamRenderer'] },
    async ({ scene, page, homePage, cmdBar, toolbar }) => {
      await page.addInitScript(async () => {
        localStorage.setItem(
          'persistCode',
          `@settings(defaultLengthUnit = mm)
sketch002 = startSketchOn(XY)
profile002 = startProfile(sketch002, at = [72.24, -52.05])
  |> angledLine(angle = 0, length = 181.26, tag = $rectangleSegmentA001)
  |> angledLine(angle = segAng(rectangleSegmentA001) - 90, length = 21.54)
  |> angledLine(angle = segAng(rectangleSegmentA001), length = -segLen(rectangleSegmentA001))
  |> line(endAbsolute = [profileStartX(%), profileStartY(%)])
  |> close()
extrude002 = extrude(profile002, length = 150)`
        )
      })

      await page.setBodyDimensions({ width: 500, height: 500 })

      await homePage.goToModelingScene()
      await toolbar.closePane(DefaultLayoutPaneID.Code)

      await scene.connectionEstablished()
      await scene.settled()

      // expect pixel color to be background color
      const offModelBefore = await scene.convertPagePositionToStream(
        0.1,
        0.9,
        'ratio'
      )
      const onModelBefore = await scene.convertPagePositionToStream(
        0.5,
        0.5,
        'ratio'
      )

      await scene.expectPixelColor(
        TEST_COLORS.DARK_MODE_BKGD,
        offModelBefore,
        15
      )
      const standardModelGrey: TestColor = [100, 100, 100]
      await scene.expectPixelColor(standardModelGrey, onModelBefore, 15)

      await page.setBodyDimensions({ width: 1000, height: 500 })
      await scene.settled()

      const offModelAfter = await scene.convertPagePositionToStream(
        0.9,
        0.5,
        'ratio'
      )
      const onModelAfter = await scene.convertPagePositionToStream(
        0.5,
        0.5,
        'ratio'
      )

      await scene.expectPixelColor(
        TEST_COLORS.DARK_MODE_BKGD,
        offModelAfter,
        15
      )
      await scene.expectPixelColor(standardModelGrey, onModelAfter, 15)
    }
  )
  test(
    'when engine fails export we handle the failure and alert the user',
    { tag: ['@skipLocalEngine', '@localRenderer'] },
    async ({ scene, page, homePage, cmdBar }) => {
      await page.addInitScript(
        async ({ code }) => {
          localStorage.setItem('persistCode', code)
          ;(window as any).playwrightSkipFilePicker = true
        },
        { code: TEST_CODE_TRIGGER_ENGINE_EXPORT_ERROR }
      )

      await page.setBodyDimensions({ width: 1000, height: 500 })

      await homePage.goToModelingScene()

      await scene.connectionEstablished()
      await scene.settled()

      // export the model
      const exportButton = page.getByTestId('export-pane-button')
      await expect(exportButton).toBeVisible()

      // Click the export button
      await exportButton.click()

      // Click the stl.
      const stlOption = page.getByText('glTF')
      await expect(stlOption).toBeVisible()

      await page.keyboard.press('Enter')

      // Click the checkbox
      await cmdBar.submit()

      // Find the toast.
      // Look out for the toast message
      const exportingToastMessage = page.getByText(`Exporting...`)

      const engineErrorToastMessage = page.getByText(`Nothing to export`)
      await expect(engineErrorToastMessage).toBeVisible()

      // Make sure the exporting toast is gone
      await expect(exportingToastMessage).not.toBeVisible()

      // Click the code editor
      await page.locator('.cm-content').click()

      // Expect the toast to be gone
      await expect(engineErrorToastMessage).not.toBeVisible({ timeout: 7_000 })

      // Now add in code that works.
      await scene.waitForExecutionDoneAfter(async () => {
        await page.locator('.cm-content').fill(bracket)
        await page.keyboard.press('End')
        await page.keyboard.press('Enter')
      })
      await scene.settled()

      // Click the export button
      await expect(exportButton).toBeEnabled()
      await exportButton.click()

      // Click the stl.
      await expect(stlOption).toBeVisible()
      await page.keyboard.press('Enter')

      // Click the checkbox
      await cmdBar.submit()

      // A fast export can complete before its progress toast is observed.
      const successToastMessage = page.getByText(`Exported successfully`)
      await expect(successToastMessage.first()).toBeVisible({ timeout: 15_000 })
      await expect(exportingToastMessage).not.toBeVisible()
      await expect(engineErrorToastMessage).not.toBeVisible()
    }
  )
  // We updated this test such that you can have multiple exports going at once.
  test(
    'ensure you CAN export while an export is already going',
    { tag: ['@skipLocalEngine', '@localRenderer'] },
    async ({
      page,
      homePage,
      cmdBar,
      scene: sceneFixture,
      debug: debugFixture,
    }) => {
      await test.step('Set up the code and durations', async () => {
        await page.addInitScript(
          async ({ code }) => {
            localStorage.setItem('persistCode', code)
            ;(window as any).playwrightSkipFilePicker = true
          },
          {
            code: bracket,
          }
        )

        await page.setBodyDimensions({ width: 1000, height: 500 })

        await homePage.goToModelingScene()
        await sceneFixture.waitForSketchButtonEnabled()

        // wait for execution done
        await debugFixture.open()
        await debugFixture.expectCommandLog(
          '[data-message-type="execution-done"]'
        )
        await debugFixture.close()

        // expect zero errors in guter
        await expect(page.locator('.cm-lint-marker-error')).not.toBeVisible()
      })

      const errorToastMessage = page.getByText(`Error while exporting`)
      const exportingToastMessage = page.getByText(`Exporting...`)
      const engineErrorToastMessage = page.getByText(`Nothing to export`)
      const alreadyExportingToastMessage = page.getByText(`Already exporting`)
      const successToastMessage = page.getByText(`Exported successfully`)

      await test.step('second export', async () => {
        await clickExportButton(page, cmdBar)

        await expect(exportingToastMessage).toBeVisible()

        await clickExportButton(page, cmdBar)

        await test.step('The first export still succeeds', async () => {
          await Promise.all([
            expect(exportingToastMessage).toHaveCount(0, { timeout: 15_000 }),
            expect(errorToastMessage).not.toBeVisible(),
            expect(engineErrorToastMessage).not.toBeVisible(),
            // Overlapping exports can each retain a success notification.
            expect(successToastMessage.first()).toBeVisible({
              timeout: 15_000,
            }),
            expect(alreadyExportingToastMessage).not.toBeVisible({
              timeout: 15_000,
            }),
          ])
        })
      })

      await test.step('Successful, unblocked export', async () => {
        const previousSuccessToastCount = await successToastMessage.count()

        // Try exporting again.
        await clickExportButton(page, cmdBar)

        // Expect it to succeed.
        await Promise.all([
          expect(exportingToastMessage).toHaveCount(0, { timeout: 15_000 }),
          expect(errorToastMessage).not.toBeVisible(),
          expect(engineErrorToastMessage).not.toBeVisible(),
          expect(alreadyExportingToastMessage).not.toBeVisible(),
        ])

        await expect
          .poll(() => successToastMessage.count(), { timeout: 15_000 })
          .toBeGreaterThan(previousSuccessToastCount)
      })
    }
  )

  test(
    `Network health indicator only appears in modeling view`,
    { tag: '@localRenderer' },
    async ({ page, folderSetupFn }) => {
      await folderSetupFn(async (dir) => {
        const bracketDir = path.join(dir, 'bracket')
        await fsp.mkdir(bracketDir, { recursive: true })
        await fsp.copyFile(
          executorInputPath('cylinder-inches.kcl'),
          path.join(bracketDir, 'main.kcl')
        )
      })
      await page.setBodyDimensions({ width: 1200, height: 500 })

      // Locators
      const projectsHeading = page.getByRole('heading', { level: 1 })
      const projectLink = page.getByRole('link', { name: 'bracket' })
      const networkHealthIndicator = page.getByTestId(/network-toggle/)

      await test.step('Check the home page', async () => {
        await expect(projectsHeading).toBeVisible()
        await expect(projectLink).toBeVisible()
        await expect(networkHealthIndicator).not.toBeVisible()
      })

      await test.step('Open the project', async () => {
        await projectLink.click()
      })

      await test.step('Check the modeling view', async () => {
        await expect(projectsHeading).not.toBeVisible()
        await expect(networkHealthIndicator).toBeVisible()
      })
    }
  )

  test(`View gizmo stays visible even when zoomed out all the way`, async ({
    page,
    homePage,
    scene,
    editor: editorFixture,
  }) => {
    // Constants and locators
    const planeColor: [number, number, number] = [50, 44, 45]
    const bgColor: [number, number, number] = [30, 30, 30]
    const middlePixelIsColor = async (color: [number, number, number]) => {
      return scene.getGreatestPixDiff({ x: 600, y: 250 }, color)
    }
    const gizmo = page.locator('[aria-label*=gizmo]')

    await test.step(`Load an empty file`, async () => {
      await page.addInitScript(async () => {
        localStorage.setItem('persistCode', '@settings(defaultLengthUnit = in)')
      })
      await page.setBodyDimensions({ width: 1200, height: 500 })
      await homePage.goToModelingScene()
      await scene.waitForSketchButtonEnabled()
      await editorFixture.closePane()
    })

    await test.step(`Zoom out until you can't see the default planes`, async () => {
      await expect
        .poll(async () => middlePixelIsColor(planeColor), {
          timeout: 5000,
          message: 'Plane color is visible',
        })
        .toBeLessThanOrEqual(20)
      await expect(scene.startEditSketchBtn).toBeEnabled()

      let maxZoomOuts = 10
      let middlePixelIsBackgroundColor =
        (await middlePixelIsColor(bgColor)) < 10

      console.time('pressing control')
      await page.keyboard.down('Control')

      while (!middlePixelIsBackgroundColor && maxZoomOuts > 0) {
        await page.waitForTimeout(100)
        await page.mouse.move(650, 460)
        console.time('moved to start point')
        await page.mouse.down({ button: 'right' })
        console.time('moused down')
        await page.mouse.move(650, 50, { steps: 20 })
        console.time('moved to end point')
        await page.waitForTimeout(100)
        await page.mouse.up({ button: 'right' })
        console.time('moused up')
        maxZoomOuts--
        middlePixelIsBackgroundColor = (await middlePixelIsColor(bgColor)) < 15
      }
      await page.keyboard.up('Control')

      expect(middlePixelIsBackgroundColor, {
        message: 'We should not see the default planes',
      }).toBeTruthy()
    })

    await test.step(`Check that the gizmo is still visible`, async () => {
      await expect(gizmo).toBeVisible()
    })
  })

  test(`Refreshing the app doesn't cause the stream to pause on long-executing files @streamRenderer`, async ({
    homePage,
    scene,
    toolbar,
    viewport,
    folderSetupFn,
  }) => {
    await folderSetupFn(async (dir) => {
      const legoDir = path.join(dir, 'lego')
      await fsp.mkdir(legoDir, { recursive: true })
      await fsp.copyFile(
        executorInputPath('e2e-can-sketch-on-chamfer.kcl'),
        path.join(legoDir, 'main.kcl')
      )
    })

    await test.step(`Test setup`, async () => {
      await homePage.openProject('lego')
      await toolbar.closePane(DefaultLayoutPaneID.Code)
    })
    await test.step(`Waiting for scene to settle`, async () => {
      await scene.connectionEstablished()
    })
    await test.step(`The part should start loading quickly, not waiting until execution is complete`, async () => {
      // TODO: use the viewport size to pick the center point, but the `viewport` fixture's values were wrong.
      await scene.expectPixelColor([116, 116, 116], { x: 500, y: 250 }, 15)
    })
  })

  test(
    `Toolbar doesn't show modeling tools during sketch plane selection animation`,
    { tag: '@streamRenderer' },
    async ({ page, homePage, toolbar }) => {
      await test.step('Load an empty file', async () => {
        await page.addInitScript(async () => {
          localStorage.setItem('persistCode', '')
        })
        await page.setBodyDimensions({ width: 1200, height: 500 })
        await homePage.goToModelingScene()
      })

      await test.step('Start sketch and select a plane', async () => {
        await toolbar.expectToolbarMode.toBe('modeling')
        // Click the start sketch button
        await toolbar.startSketchPlaneSelection()

        // Click on a default plane at position [700, 200]
        await page.mouse.click(700, 200)

        // Check that the modeling toolbar doesn't appear during the animation
        // The animation typically takes around 500ms, so we'll check for a second
        await toolbar.expectToolbarMode.not.toBe('modeling')

        // After animation completes, we should see the sketching toolbar.
        await toolbar.expectToolbarMode.toBe('sketchSolve')
      })
    }
  )

  test(
    `Delete via feature tree then open code pane, never crash`,
    { tag: '@localRenderer' },
    async ({
      homePage,
      toolbar,
      editor,
      page,
      scene,
      cmdBar,
      folderSetupFn,
    }) => {
      await folderSetupFn(async (dir) => {
        const bracketDir = path.join(dir, 'test-sample')
        await fsp.mkdir(bracketDir, { recursive: true })
        await fsp.writeFile(
          path.join(bracketDir, 'main.kcl'),
          `x = 5
plane001 = offsetPlane(XZ, offset = x)
plane002 = offsetPlane(XZ, offset = -2 * x)`
        )
      })
      await homePage.openProject('test-sample')
      await scene.settled()
      await expect(toolbar.startSketchBtn).toBeEnabled({ timeout: 20_000 })
      const operationButton = await toolbar.getFeatureTreeOperation(
        'plane002',
        0
      )

      await test.step('Delete offset plane via feature tree selection', async () => {
        await expect(operationButton.last()).toBeVisible({ timeout: 10_000 })
        await editor.closePane()
        await operationButton.first().click({ button: 'left' })
        await page.keyboard.press('Delete')
        await scene.settled()
      })

      await test.step(`Open the code pane, don't crash`, async () => {
        await editor.openPane()
        await expect(page.getByText('unexpected error')).not.toBeVisible()
        await editor.expectEditor.toContain(`x = 5`)
        await editor.expectEditor.toContain(`plane001`)
        await editor.expectEditor.not.toContain(`plane002`)
      })
    }
  )

  test.fail(
    'Console errors cause tests to fail',
    async ({ page, homePage, debug: debugFixture }) => {
      await homePage.goToModelingScene()
      await debugFixture.openAndClear()

      await page.getByTestId('custom-cmd-input').fill('foobar')
      await page.getByTestId('custom-cmd-send-button').scrollIntoViewIfNeeded()
      await page.getByTestId('custom-cmd-send-button').click()
    }
  )

  test(
    'Interrupting a long-executing file with navigation executes the new file',
    { tag: '@localRenderer' },
    async ({
      page,
      homePage,
      scene,
      toolbar,
      folderSetupFn,
      debug: debugFixture,
      fileTree,
    }) => {
      await folderSetupFn(async (dir) => {
        const testDir = path.join(dir, 'test')
        await fsp.mkdir(testDir, { recursive: true })
        await fsp.writeFile(
          path.join(testDir, 'sphere.kcl'),
          `export fn sphere(sphereRadius) {
  // build sphere by revolving a semicircular profile (XZ)
  sketch = startSketchOn(XZ)
  profile = sketch
    |> startProfile(at = [sphereRadius, 0])
    |> arc(angleStart = 0, angleEnd = 180, radius = sphereRadius)
    |> close()

  return profile |> revolve(axis = X)
}`,
          'utf-8'
        )
        await fsp.writeFile(
          path.join(testDir, 'main.kcl'),
          `import sphere from "sphere.kcl"

export cloud = patternCircular3d(sphere(sphereRadius=2), instances = 10, axis = [1, 1, 0], center = [20, 2, 20])
  |> patternCircular3d(instances = 10, axis = [1, 1, 0], center = [0, 20, 0])
  |> patternCircular3d(instances = 10, axis = [0, 0, 1], center = [100, 10, 10])`,
          'utf-8'
        )
        await fsp.writeFile(
          path.join(testDir, 'target.kcl'),
          `sketch001 = startSketchOn(YZ)
profile001 = startProfile(sketch001, at = [0, 0])
  |> angledLine(angle = 0deg, length = 16.1, tag = $rectangleSegmentA001)
  |> angledLine(angle = segAng(rectangleSegmentA001) + 90deg, length = 10.72)
  |> angledLine(angle = segAng(rectangleSegmentA001), length = -segLen(rectangleSegmentA001))
  |> line(endAbsolute = [profileStartX(%), profileStartY(%)])
  |> close()
extrude001 = extrude(profile001, length = 5)
`,
          'utf-8'
        )
      })

      await homePage.openProject('test')
      await toolbar.openPane(DefaultLayoutPaneID.Debug)
      await toolbar.openPane(DefaultLayoutPaneID.Files)

      await scene.connectionEstablished()
      await fileTree.openFile('target.kcl')
      // Extrude is only present in the target file, not main.kcl, so we know the new file has executed
      // just by navigating
      await debugFixture.waitForCommandReceived('extrude')
    }
  )
})

async function clickExportButton(page: Page, cmdBar: CmdBarFixture) {
  await test.step('Running export flow', async () => {
    // export the model
    const exportButton = page.getByTestId('export-pane-button')
    await expect(exportButton).toBeEnabled()

    // Click the export button
    await exportButton.click()

    // Click the gltf.
    const gltfOption = page.getByRole('option', { name: 'glTF' })
    await expect(gltfOption).toBeVisible()

    await page.keyboard.press('Enter')

    // Click the checkbox
    await cmdBar.submit()
  })
}

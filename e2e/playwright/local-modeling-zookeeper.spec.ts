import { resetView } from '@e2e/playwright/lib/sceneSupport'
import { expect, test } from '@e2e/playwright/zoo-test'
import { DefaultLayoutPaneID } from '@src/lib/layout/configs/default'

const filletCode = `@settings(kclVersion = 3.0, defaultLengthUnit = mm)
sketch001 = sketch(on = XY) {
  line1 = line(start = [var -12mm, var -6mm], end = [var -12mm, var 6mm])
  line2 = line(start = [var -12mm, var 6mm], end = [var 12mm, var 6mm])
  coincident([line1.end, line2.start])
  line3 = line(start = [var 12mm, var 6mm], end = [var 12mm, var -6mm])
  coincident([line2.end, line3.start])
  line4 = line(start = [var 12mm, var -6mm], end = [var -12mm, var -6mm])
  coincident([line3.end, line4.start])
}
hide(sketch001)
region001 = region(segments = [sketch001.line1, sketch001.line2])
extrude001 = extrude(region001, length = -12mm)`

const shellCode = `@settings(kclVersion = 3.0, defaultLengthUnit = in)
sketch001 = sketch(on = XZ) {
  circle1 = circle(start = [var 30in, var 0in], center = [var 0in, var 0in])
}
region001 = region(segments = [sketch001.circle1])
extrude001 = extrude(region001, length = 30in)`

const extrudeCode = `@settings(kclVersion = 3.0, defaultLengthUnit = mm)
sketch001 = sketch(on = XY) {
  circle1 = circle(start = [var 5mm, var 0mm], center = [var 0mm, var 0mm])
}
region001 = region(segments = [sketch001.circle1])`

test.describe(
  'Local KCL edits in the Zookeeper panel',
  { tag: ['@desktop', '@macos', '@localRenderer', '@zookeeper'] },
  () => {
    test.skip(
      process.platform !== 'darwin' || !process.env.VITE_ZOO_API_TOKEN,
      'The Desktop pilot requires macOS and a Zoo API token'
    )
    test.describe.configure({ mode: 'default' })

    test('writes and executes Fillet KCL for a selected edge', async ({
      page,
      homePage,
      scene,
      editor,
      toolbar,
      copilot,
      modelingDialog,
    }) => {
      test.setTimeout(600_000)
      await page.setBodyDimensions({ width: 1000, height: 500 })
      await homePage.goToModelingScene()
      await scene.settled()
      await editor.openPane()
      await scene.waitForExecutionDoneAfter(() =>
        editor.replaceCode('', filletCode)
      )
      await editor.closePane()
      await resetView(scene)
      const [clickEdge] = await scene.makeSelectionHelpers({
        kind: 'edge',
        index: 4,
        stream: { x: 600, y: 205, format: 'pixels' },
      })
      await clickEdge()
      await expect(toolbar.selectionStatus).toContainText('1 edge')

      await toolbar.openPane(DefaultLayoutPaneID.Zookeeper)
      await copilot.conversationInput.fill('Round these edges by 2 mm')
      await copilot.submitButton.click()

      const result = page.getByTestId('local-kcl-edit')
      await expect(result).toContainText(
        'KCL updated and CAD operation completed.',
        {
          timeout: 600_000,
        }
      )
      await editor.expectEditor.toContain('fillet001 = fillet(')
      await editor.expectEditor.toContain('radius = 2mm')
      await expect(modelingDialog.locator).toHaveCount(0)
    })

    test('writes and executes Shell KCL for a selected face', async ({
      page,
      homePage,
      scene,
      editor,
      toolbar,
      copilot,
      modelingDialog,
    }) => {
      test.setTimeout(600_000)
      await page.setBodyDimensions({ width: 1000, height: 500 })
      await homePage.goToModelingScene()
      await scene.settled()
      await editor.openPane()
      await scene.waitForExecutionDoneAfter(() =>
        editor.replaceCode('', shellCode)
      )
      await editor.closePane()
      await resetView(scene)
      const capId = await page.evaluate(() => {
        const caps = [
          ...window.app.singletons.kclManager.artifactGraph.values(),
        ].filter(
          (artifact) => artifact.type === 'cap' && artifact.subType === 'end'
        )
        if (caps.length !== 1)
          throw new Error(`Expected one end cap, found ${caps.length}`)
        return caps[0].id
      })
      const [clickFace] = await scene.makeSelectionHelpers({
        kind: 'bodyFace',
        id: capId,
        stream: { x: 575, y: 200, format: 'pixels' },
      })
      await clickFace()
      await expect(toolbar.selectionStatus).toContainText('1 face')

      await toolbar.openPane(DefaultLayoutPaneID.Zookeeper)
      await copilot.conversationInput.fill('Hollow this with 1.5 mm walls')
      await copilot.submitButton.click()

      const result = page.getByTestId('local-kcl-edit')
      await expect(result).toContainText(
        'KCL updated and CAD operation completed.',
        {
          timeout: 600_000,
        }
      )
      await editor.expectEditor.toContain('shell001 = shell(')
      await editor.expectEditor.toContain('thickness = 1.5mm')
      await expect(modelingDialog.locator).toHaveCount(0)
    })

    test('writes and executes Appearance KCL for a selected face', async ({
      page,
      homePage,
      scene,
      editor,
      toolbar,
      copilot,
      modelingDialog,
    }) => {
      test.setTimeout(600_000)
      await page.setBodyDimensions({ width: 1000, height: 500 })
      await homePage.goToModelingScene()
      await scene.settled()
      await editor.openPane()
      await scene.waitForExecutionDoneAfter(() =>
        editor.replaceCode('', shellCode)
      )
      await editor.closePane()
      await resetView(scene)
      const capId = await page.evaluate(() => {
        const caps = [
          ...window.app.singletons.kclManager.artifactGraph.values(),
        ].filter(
          (artifact) => artifact.type === 'cap' && artifact.subType === 'end'
        )
        if (caps.length !== 1)
          throw new Error(`Expected one end cap, found ${caps.length}`)
        return caps[0].id
      })
      const [clickFace] = await scene.makeSelectionHelpers({
        kind: 'bodyFace',
        id: capId,
        stream: { x: 575, y: 200, format: 'pixels' },
      })
      await clickFace()
      await expect(toolbar.selectionStatus).toContainText('1 face')

      await toolbar.openPane(DefaultLayoutPaneID.Zookeeper)
      await copilot.conversationInput.fill('change the colour of this to white')
      await copilot.submitButton.click()

      await expect(page.getByTestId('local-kcl-edit')).toContainText(
        'KCL updated and CAD operation completed.',
        { timeout: 600_000 }
      )
      await editor.expectEditor.toContain(
        'appearance001 = appearance(extrude001, color = "#FFFFFF")'
      )
      await expect(modelingDialog.locator).toHaveCount(0)
    })

    test('writes and executes Extrude KCL for a selected profile', async ({
      page,
      homePage,
      scene,
      editor,
      toolbar,
      copilot,
      modelingDialog,
    }) => {
      test.setTimeout(600_000)
      await homePage.goToModelingScene()
      await scene.settled()
      await editor.openPane()
      await scene.waitForExecutionDoneAfter(() =>
        editor.replaceCode('', extrudeCode)
      )
      await editor.selectText('region001 = region')

      await toolbar.openPane(DefaultLayoutPaneID.Zookeeper)
      await copilot.conversationInput.fill('Extrude this sketch 20 mm')
      await copilot.submitButton.click()

      const result = page.getByTestId('local-kcl-edit')
      await expect(result).toContainText(
        'KCL updated and CAD operation completed.',
        {
          timeout: 600_000,
        }
      )
      await editor.expectEditor.toContain('extrude001 = extrude(')
      await editor.expectEditor.toContain('length = 20mm')
      await expect(modelingDialog.locator).toHaveCount(0)
    })

    test('chooses a new KCL name when Extrude already exists', async ({
      page,
      homePage,
      scene,
      editor,
      toolbar,
      copilot,
    }) => {
      test.setTimeout(600_000)
      await homePage.goToModelingScene()
      await scene.settled()
      await editor.openPane()
      await scene.waitForExecutionDoneAfter(() =>
        editor.replaceCode(
          '',
          `${extrudeCode}\nregion002 = region(segments = [sketch001.circle1])\nextrude001 = extrude(region001, length = 10mm)`
        )
      )
      await editor.selectText('region002 = region')

      await toolbar.openPane(DefaultLayoutPaneID.Zookeeper)
      await copilot.conversationInput.fill('mini: Extrude this sketch 20 mm')
      await copilot.submitButton.click()

      await expect(page.getByTestId('local-kcl-edit')).toContainText(
        'KCL updated and CAD operation completed.',
        { timeout: 600_000 }
      )
      await editor.expectEditor.toContain('extrude001 = extrude(')
      await editor.expectEditor.toContain(
        'extrude002 = extrude(region002, length = 20mm)'
      )
      await editor.codeContent.focus()
      await page.keyboard.press('ControlOrMeta+Z')
      await editor.expectEditor.not.toContain('extrude002 = extrude(')
    })

    test('makes no KCL change for an unsupported request', async ({
      page,
      homePage,
      scene,
      toolbar,
      copilot,
      editor,
    }) => {
      test.setTimeout(600_000)
      await homePage.goToModelingScene()
      await scene.settled()
      const originalCode = await editor.getCurrentCode()
      await toolbar.openPane(DefaultLayoutPaneID.Zookeeper)
      await copilot.conversationInput.fill('mini: Paint this part blue')
      await copilot.submitButton.click()
      await expect(page.getByTestId('local-kcl-edit')).toContainText(
        'The local model could not make one KCL edit',
        { timeout: 600_000 }
      )
      expect(await editor.getCurrentCode()).toBe(originalCode)
    })
  }
)

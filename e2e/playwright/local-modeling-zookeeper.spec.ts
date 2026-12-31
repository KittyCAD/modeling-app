import { projectHistoryButtons } from '@e2e/playwright/lib/editorTestUtils'
import { resetView } from '@e2e/playwright/lib/sceneSupport'
import { getEndCapId } from '@e2e/playwright/lib/solidSelection'
import { expect, test } from '@e2e/playwright/zoo-test'
import type { Page } from '@playwright/test'
import { DefaultLayoutPaneID } from '@src/lib/layout/configs/default'

async function selectMini(page: Page) {
  const ready = page.getByText('Mini ready')
  const unavailable = page.getByText(/^Mini unavailable/)
  await expect(ready.or(unavailable).first()).toBeVisible({
    timeout: 300_000,
  })
  if (await unavailable.isVisible()) {
    throw new Error((await unavailable.textContent()) ?? 'Mini unavailable')
  }
  await expect(ready).toBeVisible()
  const mini = page
    .getByRole('group', { name: 'Assistant' })
    .getByRole('button', { name: 'Mini · local' })
  await mini.click()
  await expect(mini).toHaveAttribute('aria-pressed', 'true')
}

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

const parameterCode = filletCode
  .replace('sketch001 = sketch', 'blockHeight = 12mm\nsketch001 = sketch')
  .replace(
    'extrude001 = extrude(region001, length = -12mm)',
    'extrude001 = extrude(region001, length = blockHeight)'
  )

test.describe(
  'Local modeling requests in the Zookeeper panel',
  { tag: ['@desktop', '@macos', '@localRenderer', '@zookeeper'] },
  () => {
    test.skip(
      process.platform !== 'darwin' || !process.env.VITE_ZOO_API_TOKEN,
      'The Desktop pilot requires macOS and a Zoo API token'
    )
    test.describe.configure({ mode: 'default' })

    test('applies a Fillet to selected edges from one mini prompt', async ({
      page,
      homePage,
      scene,
      editor,
      toolbar,
      copilot,
      modelingDialog,
    }) => {
      test.setTimeout(300_000)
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
      })
      await clickEdge()
      await expect(toolbar.selectionStatus).toContainText('1 edge')

      await toolbar.openPane(DefaultLayoutPaneID.Zookeeper)
      await selectMini(page)
      await copilot.conversationInput.fill('Round these edges by 2 mm')
      await copilot.submitButton.click()

      await editor.expectEditor.toContain('fillet001 = fillet(')
      await expect(page.getByTestId('local-modeling-suggestion')).toHaveCount(0)
      await expect(modelingDialog.locator).toHaveCount(0)

      const { undo, redo } = projectHistoryButtons(page)
      await undo.click()
      await editor.expectEditor.not.toContain('fillet001 = fillet(')
      await redo.click()
      await editor.expectEditor.toContain('fillet001 = fillet(')
    })

    test('applies a symmetric Chamfer to a selected edge', async ({
      page,
      homePage,
      scene,
      editor,
      toolbar,
      copilot,
      modelingDialog,
    }) => {
      test.setTimeout(300_000)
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
      })
      await clickEdge()
      await expect(toolbar.selectionStatus).toContainText('1 edge')

      await toolbar.openPane(DefaultLayoutPaneID.Zookeeper)
      await selectMini(page)
      await copilot.conversationInput.fill('Bevel these edges by 2 mm')
      await copilot.submitButton.click()

      await editor.expectEditor.toContain('chamfer001 = chamfer(')
      await expect(modelingDialog.locator).toHaveCount(0)

      const { undo, redo } = projectHistoryButtons(page)
      await undo.click()
      await editor.expectEditor.not.toContain('chamfer001 = chamfer(')
      await redo.click()
      await editor.expectEditor.toContain('chamfer001 = chamfer(')
    })

    test('applies a Shell to a selected face from one mini prompt', async ({
      page,
      homePage,
      scene,
      editor,
      toolbar,
      copilot,
      modelingDialog,
    }) => {
      test.setTimeout(300_000)
      await page.setBodyDimensions({ width: 1000, height: 500 })
      await homePage.goToModelingScene()
      await scene.settled()
      await editor.openPane()
      await scene.waitForExecutionDoneAfter(() =>
        editor.replaceCode('', shellCode)
      )
      await editor.closePane()
      await resetView(scene)
      const capId = await getEndCapId(page, 'extrude001')
      const [clickFace] = await scene.makeSelectionHelpers({
        kind: 'bodyFace',
        id: capId,
      })
      await clickFace()
      await expect(toolbar.selectionStatus).toContainText('1 face')

      await toolbar.openPane(DefaultLayoutPaneID.Zookeeper)
      await selectMini(page)
      await copilot.conversationInput.fill('Hollow this with 1.5 mm walls')
      await copilot.submitButton.click()

      await editor.expectEditor.toContain('shell001 = shell(')
      await expect(modelingDialog.locator).toHaveCount(0)

      const { undo, redo } = projectHistoryButtons(page)
      await undo.click()
      await editor.expectEditor.not.toContain('shell001 = shell(')
      await redo.click()
      await editor.expectEditor.toContain('shell001 = shell(')
    })

    test('extrudes a selected profile from one mini prompt', async ({
      homePage,
      scene,
      editor,
      toolbar,
      copilot,
      modelingDialog,
      page,
    }) => {
      test.setTimeout(300_000)
      await homePage.goToModelingScene()
      await scene.settled()
      await editor.openPane()
      await scene.waitForExecutionDoneAfter(() =>
        editor.replaceCode('', extrudeCode)
      )
      await editor.selectText('region001 = region')

      await toolbar.openPane(DefaultLayoutPaneID.Zookeeper)
      await selectMini(page)
      await copilot.conversationInput.fill('Extrude this sketch 20 mm')
      await copilot.submitButton.click()

      await editor.expectEditor.toContain('extrude001 = extrude(')
      await expect(modelingDialog.locator).toHaveCount(0)

      const { undo, redo } = projectHistoryButtons(page)
      await undo.click()
      await editor.expectEditor.not.toContain('extrude001 = extrude(')
      await redo.click()
      await editor.expectEditor.toContain('extrude001 = extrude(')
    })

    for (const { command, prompt, call } of [
      {
        command: 'Translate',
        prompt: 'Move this body 5 mm along X',
        call: 'translate(',
      },
      {
        command: 'Rotate',
        prompt: 'Rotate this body 30 degrees around Z',
        call: 'rotate(',
      },
      {
        command: 'Scale',
        prompt: 'Scale this body by 1.2',
        call: 'scale(',
      },
    ]) {
      test(`applies ${command} to the only body without a selection`, async ({
        page,
        homePage,
        scene,
        editor,
        toolbar,
        copilot,
        modelingDialog,
      }) => {
        test.setTimeout(300_000)
        await page.setBodyDimensions({ width: 1000, height: 500 })
        await homePage.goToModelingScene()
        await scene.settled()
        await editor.openPane()
        await scene.waitForExecutionDoneAfter(() =>
          editor.replaceCode('', filletCode)
        )
        await editor.closePane()
        await expect(toolbar.selectionStatus).toContainText('No selection')

        await toolbar.openPane(DefaultLayoutPaneID.Zookeeper)
        await selectMini(page)
        await copilot.conversationInput.fill(prompt)
        await copilot.submitButton.click()

        await editor.expectEditor.toContain(call)
        await expect(
          page.getByText(`Applied ${command}. The model updated.`)
        ).toBeVisible()
        await expect(modelingDialog.locator).toHaveCount(0)

        const { undo, redo } = projectHistoryButtons(page)
        await undo.click()
        await editor.expectEditor.not.toContain(call)
        await redo.click()
        await editor.expectEditor.toContain(call)
      })
    }

    test('offsets a selected construction plane', async ({
      page,
      homePage,
      scene,
      editor,
      toolbar,
      copilot,
      modelingDialog,
    }) => {
      test.setTimeout(300_000)
      await homePage.goToModelingScene()
      await scene.settled()
      await toolbar.selectDefaultPlane('Top plane')
      await expect(toolbar.selectionStatus).not.toContainText('No selection')

      await toolbar.openPane(DefaultLayoutPaneID.Zookeeper)
      await selectMini(page)
      await copilot.conversationInput.fill('Offset this plane by -10 mm')
      await copilot.submitButton.click()

      await editor.expectEditor.toContain('offsetPlane(')
      await expect(
        page.getByText('Applied Offset plane. The model updated.')
      ).toBeVisible()
      await expect(modelingDialog.locator).toHaveCount(0)

      const { undo, redo } = projectHistoryButtons(page)
      await undo.click()
      await editor.expectEditor.not.toContain('offsetPlane(')
      await redo.click()
      await editor.expectEditor.toContain('offsetPlane(')
    })

    test('edits the model appearance without a selection', async ({
      homePage,
      scene,
      editor,
      toolbar,
      copilot,
      modelingDialog,
      page,
    }) => {
      test.setTimeout(300_000)
      await homePage.goToModelingScene()
      await scene.settled()
      await editor.openPane()
      await scene.waitForExecutionDoneAfter(() =>
        editor.replaceCode('', filletCode)
      )
      await editor.closePane()
      await resetView(scene)
      const [clearSelection] = scene.makeMouseHelpers(0.8, 0.8, {
        format: 'ratio',
      })
      await clearSelection()
      await expect(toolbar.selectionStatus).toContainText('No selection')

      await toolbar.openPane(DefaultLayoutPaneID.Zookeeper)
      await selectMini(page)
      await copilot.conversationInput.fill(
        'Change the colour of this model to green'
      )
      await copilot.submitButton.click()

      await expect(page.getByTestId('mini-local-turn').last()).toContainText(
        'Model updated',
        { timeout: 30_000 }
      )
      await editor.openPane()
      await editor.expectEditor.toContain('color = "#00FF00"')
      await editor.expectEditor.not.toContain('metalness =')
      await editor.expectEditor.not.toContain('roughness =')
      await expect(modelingDialog.locator).toHaveCount(0)

      const { undo, redo } = projectHistoryButtons(page)
      await undo.click()
      await editor.expectEditor.not.toContain('color = "#00FF00"')
      await redo.click()
      await editor.expectEditor.toContain('color = "#00FF00"')

      await editor.closePane()
      await clearSelection()
      await expect(toolbar.selectionStatus).toContainText('No selection')
      await copilot.conversationInput.fill(
        'Change the colour of this model to blue'
      )
      await copilot.submitButton.click()
      await editor.openPane()
      await editor.expectEditor.toContain('color = "#0000FF"')
      await editor.expectEditor.not.toContain('color = "#00FF00"')
      await expect(modelingDialog.locator).toHaveCount(0)

      await editor.closePane()
      await clearSelection()
      await copilot.conversationInput.fill('Set opacity of this body to 40%')
      await copilot.submitButton.click()
      await editor.openPane()
      await editor.expectEditor.toContain('color = "#0000FF"')
      await editor.expectEditor.not.toContain('metalness =')
      await editor.expectEditor.not.toContain('roughness =')
      await editor.expectEditor.toContain('opacity = 40')
      await expect(modelingDialog.locator).toHaveCount(0)

      await undo.click()
      await editor.expectEditor.not.toContain('opacity = 40')
      await editor.expectEditor.toContain('color = "#0000FF"')
      await redo.click()
      await editor.expectEditor.toContain('opacity = 40')
    })

    test('infers an unambiguous numeric parameter without geometry selection', async ({
      homePage,
      scene,
      editor,
      toolbar,
      copilot,
      page,
    }) => {
      test.setTimeout(300_000)
      await homePage.goToModelingScene()
      await scene.settled()
      await editor.openPane()
      await scene.waitForExecutionDoneAfter(() =>
        editor.replaceCode('', parameterCode)
      )
      await toolbar.openPane(DefaultLayoutPaneID.Zookeeper)
      await selectMini(page)
      await copilot.conversationInput.fill('Change height to 25 mm')
      await copilot.submitButton.click()

      await editor.expectEditor.toContain('blockHeight = 25mm')

      const { undo, redo } = projectHistoryButtons(page)
      await undo.click()
      await editor.expectEditor.toContain('blockHeight = 12mm')
      await redo.click()
      await editor.expectEditor.toContain('blockHeight = 25mm')

      await copilot.conversationInput.fill(
        ['Change hei', 'gth to 20 mm'].join('')
      )
      await copilot.submitButton.click()
      await editor.expectEditor.toContain('blockHeight = 20mm')
    })

    test('rejects an unsupported mini request without changing KCL', async ({
      page,
      homePage,
      scene,
      toolbar,
      copilot,
      editor,
    }) => {
      test.setTimeout(300_000)
      await homePage.goToModelingScene()
      await scene.settled()
      const originalCode = await editor.getCurrentCode()
      await toolbar.openPane(DefaultLayoutPaneID.Zookeeper)
      await selectMini(page)

      await copilot.conversationInput.fill('Drill a 2 mm hole')
      await copilot.submitButton.click()
      await expect(
        page
          .getByTestId('mini-local-turn')
          .last()
          .getByText(/Describe one supported modeling edit/)
      ).toBeVisible({ timeout: 300_000 })
      expect(await editor.getCurrentCode()).toBe(originalCode)
    })
  }
)

import { resetView } from '@e2e/playwright/lib/sceneSupport'
import { expect, test } from '@e2e/playwright/zoo-test'
import {
  adversarialSupported,
  adversarialUnsupported,
  supported,
  unsupported,
} from '@root/scripts/local-modeling-command-corpus.mjs'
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

const supportedPrompts = [...supported, ...adversarialSupported]
const unsupportedPrompts = [...unsupported, ...adversarialUnsupported]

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
        stream: { x: 600, y: 205, format: 'pixels' },
      })
      await clickEdge()
      await expect(toolbar.selectionStatus).toContainText('1 edge')

      await toolbar.openPane(DefaultLayoutPaneID.Zookeeper)
      await copilot.conversationInput.fill('mini: Round these edges by 2 mm')
      await copilot.submitButton.click()

      const result = page.getByTestId('local-modeling-suggestion')
      await expect(result).toContainText('Fillet: radius 2mm', {
        timeout: 300_000,
      })
      await expect(result).toContainText(
        'Command submitted for the selected geometry.'
      )
      await expect(
        result.getByRole('button', { name: 'Open command' })
      ).toHaveCount(0)
      await editor.expectEditor.toContain('fillet001 = fillet(')
      await expect(modelingDialog.locator).toHaveCount(0)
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
      const capId = await page.evaluate(() => {
        const caps = [
          ...window.app.singletons.kclManager.artifactGraph.values(),
        ].filter(
          (artifact) => artifact.type === 'cap' && artifact.subType === 'end'
        )
        if (caps.length !== 1) {
          throw new Error(
            `Expected one extrusion end cap, found ${caps.length}`
          )
        }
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
      await copilot.conversationInput.fill(
        'mini: Hollow this with 1.5 mm walls'
      )
      await copilot.submitButton.click()

      const result = page.getByTestId('local-modeling-suggestion')
      await expect(result).toContainText('Shell: thickness 1.5mm', {
        timeout: 300_000,
      })
      await expect(result).toContainText(
        'Command submitted for the selected geometry.'
      )
      await editor.expectEditor.toContain('shell001 = shell(')
      await expect(modelingDialog.locator).toHaveCount(0)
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
      await copilot.conversationInput.fill('mini: Extrude this sketch 20 mm')
      await copilot.submitButton.click()

      const result = page.getByTestId('local-modeling-suggestion')
      await expect(result).toContainText('Extrude: length 20mm', {
        timeout: 300_000,
      })
      await expect(result).toContainText(
        'Command submitted for the selected geometry.'
      )
      await editor.expectEditor.toContain('extrude001 = extrude(')
      await expect(modelingDialog.locator).toHaveCount(0)
    })

    for (const commandName of ['Fillet', 'Shell', 'Extrude'] as const) {
      const cases = supportedPrompts.filter(
        ([, command]) => command === commandName
      )
      const code =
        commandName === 'Fillet'
          ? filletCode
          : commandName === 'Shell'
            ? shellCode
            : extrudeCode
      const argument =
        commandName === 'Fillet'
          ? 'radius'
          : commandName === 'Shell'
            ? 'thickness'
            : 'length'

      test(`applies all ${commandName} prompts through native dialogs`, async ({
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

        for (const [prompt, , expression] of cases) {
          await test.step(prompt, async () => {
            await editor.openPane()
            await scene.waitForExecutionDoneAfter(() =>
              editor.replaceCode('', code)
            )
            await editor.closePane()
            await resetView(scene)
            const [clearSelection] = scene.makeMouseHelpers(0.8, 0.8, {
              format: 'ratio',
            })
            await clearSelection()
            await expect(toolbar.selectionStatus).toContainText('No selection')

            await toolbar.openPane(DefaultLayoutPaneID.Zookeeper)
            await expect(copilot.conversationInput).toBeEnabled()
            await copilot.conversationInput.fill(`mini: ${prompt}`)
            await copilot.submitButton.click()

            const suggestion = page.getByTestId('local-modeling-suggestion')
            await expect(suggestion).toContainText(
              `${commandName}: ${argument} ${expression}`,
              { timeout: 300_000 }
            )
            await suggestion
              .getByRole('button', { name: 'Open command' })
              .click()
            await expect(modelingDialog.locator).toHaveAttribute(
              'aria-label',
              commandName
            )
            await expect(modelingDialog.input(argument)).toHaveText(expression)
            await toolbar.closePane(DefaultLayoutPaneID.Zookeeper)
            await resetView(scene)

            if (commandName === 'Fillet') {
              await modelingDialog.selection('Selection').click()
              const [clickEdge] = await scene.makeSelectionHelpers({
                kind: 'edge',
                index: 4,
                stream: { x: 600, y: 205, format: 'pixels' },
              })
              await clickEdge()
              await modelingDialog.selection('Selection').click()
            } else if (commandName === 'Shell') {
              await modelingDialog.selection('Faces').click()
              const capId = await page.evaluate(() => {
                const caps = [
                  ...window.app.singletons.kclManager.artifactGraph.values(),
                ].filter(
                  (artifact) =>
                    artifact.type === 'cap' && artifact.subType === 'end'
                )
                if (caps.length !== 1) {
                  throw new Error(
                    `Expected one extrusion end cap, found ${caps.length}`
                  )
                }
                return caps[0].id
              })
              const [clickFace] = await scene.makeSelectionHelpers({
                kind: 'bodyFace',
                id: capId,
                stream: { x: 575, y: 200, format: 'pixels' },
              })
              await clickFace()
            } else {
              await editor.selectText('region001 = region')
              await expect(modelingDialog.selection('Profiles')).toHaveText(
                '1 region'
              )
            }

            await expect(modelingDialog.submitButton).toBeEnabled()
            await scene.waitForExecutionDoneAfter(() => modelingDialog.submit())
            await scene.settled()
            await editor.expectEditor.toContain(
              `${commandName.toLowerCase()}001 = ${commandName.toLowerCase()}(`
            )
            if (prompt === cases[0][0]) {
              const undo = page.getByRole('button', {
                name: 'arrow turn left',
              })
              await expect(undo).toBeEnabled()
              await undo.click()
              await scene.settled()
              await editor.expectEditor.not.toContain(
                `${commandName.toLowerCase()}001 = ${commandName.toLowerCase()}(`
              )
            }
          })
        }
      })
    }

    test('rejects every out-of-scope prompt without opening a command', async ({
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
      await expect(copilot.conversationInput).toBeEnabled()

      for (const prompt of unsupportedPrompts) {
        await test.step(prompt, async () => {
          await copilot.conversationInput.fill(`mini: ${prompt}`)
          await copilot.submitButton.click()
          const suggestion = page.getByTestId('local-modeling-suggestion')
          await expect(suggestion).toContainText(prompt)
          await expect(suggestion).toContainText(
            'Describe one Fillet, Shell, or Extrude',
            { timeout: 300_000 }
          )
          await expect(
            suggestion.getByRole('button', { name: 'Open command' })
          ).toHaveCount(0)
        })
      }
      expect(await editor.getCurrentCode()).toBe(originalCode)
    })
  }
)

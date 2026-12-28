import { waitForWebKitBillingToSettle } from '@e2e/playwright/lib/appSetup'
import { paneRegion, openPane } from '@e2e/playwright/lib/paneSupport'
import { getPixelRGBs } from '@e2e/playwright/lib/imageAssertions'
import { expect, test } from '@e2e/playwright/zoo-test'
import { DefaultLayoutPaneID } from '@src/lib/layout'

const FEATURE_TREE_EXAMPLE_CODE = `export fn timesFive(@x) {
  return 5 * x
}
export fn triangle() {
  return startSketchOn(XZ)
    |> startProfile(at = [0, 0])
    |> xLine(length = 10)
    |> line(end = [-10, -5])
    |> line(endAbsolute = [profileStartX(%), profileStartY(%)])
    |> close()
}

length001 = timesFive(1) * 5
sketch001 = startSketchOn(XZ)
  |> startProfile(at = [20, 10])
  |> line(end = [10, 10])
  |> angledLine(angle = -45, length = length001)
  |> line(endAbsolute = [profileStartX(%), profileStartY(%)])
  |> close()
revolve001 = revolve(sketch001, axis = X)
triangle()
  |> extrude(length = 30)
plane001 = offsetPlane(XY, offset = 10)
sketch002 = startSketchOn(plane001)
  |> startProfile(at = [-20, 0])
  |> line(end = [5, -15])
  |> xLine(length = -10)
  |> line(endAbsolute = [-40, 0])
  |> line(endAbsolute = [profileStartX(%), profileStartY(%)])
  |> close()
extrude001 = extrude(sketch002, length = 10)
`

const FEATURE_TREE_FUNCTION_BODY_APPEARANCE_CODE = `export fn cylinder(d, l) {
  sketch001 = startSketchOn(XY)
  profile001 = circle(sketch001, center = [0, 0], diameter = d)
  extrude001 = extrude(profile001, length = l)
  return extrude001
}

test = cylinder(d = 2, l = 10)
`

const FEATURE_TREE_VISIBILITY_CODE = `myParameter001 = 12
// Hide a helix, leave its cylinder
cylinder = startSketchOn(XY)
  |> circle(center = [0, 0], radius = 2)
  |> extrude(length = 2mm)

helix001 = helix(revolutions = 16, angleStart = 0, cylinder)
sketch001 = startSketchOn(XZ)
profile001 = startProfile(sketch001, at = [2.96, 1.99])
  |> line(end = [0.92, -3.09])
  |> line(end = [-2.36, -0.96])
  |> line(endAbsolute = [profileStartX(%), profileStartY(%)])
  |> close()
sketch002 = startSketchOn(YZ)
extrude001 = extrude(profile001, length = 5)
hidden001 = hide([cylinder, extrude001])
`

test.use({ useTestSettings: true })

test.describe('Feature Tree pane', { tag: '@web' }, () => {
  test(
    'Feature Tree follows the duplicate when the original Modeling Area is locked',
    { tag: ['@browsers', '@default-workspace'] },
    async ({
      page,
      fs,
      folderSetupFn,
      homePage,
      toolbar,
      modelingDialog,
      cmdBar,
    }) => {
      await page.setViewportSize({ width: 1600, height: 900 })
      await waitForWebKitBillingToSettle(page)
      const projectName = 'split-modeling'
      const { dir } = await folderSetupFn(async (dir) => {
        const project = await fs.join(dir, projectName)
        await fs.mkdir(project, { recursive: true })
        for (const [file, body] of [
          ['main.kcl', 'assemblyBody'],
          ['wheel.kcl', 'wheelHub'],
        ]) {
          const code = `@settings(kclVersion = 3.0)
profile = sketch(on = XY) {
  rim = circle(center = [var 0mm, var 0mm], start = [var 10mm, var 0mm])
}
disk = region(segments = [profile.rim])
${body} = extrude(disk, length = 5mm)`
          await fs.writeFile(
            await fs.join(project, file),
            new TextEncoder().encode(code)
          )
        }
      })
      await homePage.openProject(projectName)
      const tree = toolbar.featureTreePane
      const assembly = tree.getByRole('button', { name: /assemblyBody/ })
      const hub = tree.getByRole('button', { name: /wheelHub/ })
      await expect(assembly).toBeEnabled({ timeout: 45_000 })

      const views = page.getByTestId('area-kcl.modeling')
      const original = views.first()
      const filenames = views.getByTestId('area-file-name')
      await original.locator('header').first().hover()
      await filenames.first().click({ button: 'right' })
      await page.getByRole('menuitem', { name: 'Duplicate to right' }).click()
      await expect(views).toHaveCount(2)
      await original.locator('header').first().hover()
      await original.getByTitle('Lock to this file').click()
      await page
        .getByRole('treeitem', { name: 'wheel.kcl', exact: true })
        .click()
      await expect(filenames).toHaveText(['main.kcl', 'wheel.kcl'])
      await expect(hub).toBeEnabled({ timeout: 45_000 })
      await expect(assembly).toHaveCount(0)

      const mainPath = await fs.join(dir, projectName, 'main.kcl')
      const wheelPath = await fs.join(dir, projectName, 'wheel.kcl')
      const originalMain = await fs.readFile(mainPath, 'utf8')
      const readWheel = () => fs.readFile(wheelPath, 'utf8')

      await hub.dblclick()
      await expect(modelingDialog.input('length')).toHaveText(/^5(mm)?$/)
      await modelingDialog.fillInput('length', '9mm')
      await modelingDialog.submit()
      await expect.poll(readWheel).toContain('length = 9mm')
      await expect(fs.readFile(mainPath, 'utf8')).resolves.toBe(originalMain)

      await expect(hub).toBeEnabled({ timeout: 45_000 })
      await tree.getByRole('button', { name: 'Feature Tree menu' }).click()
      await page.getByRole('menuitem', { name: 'Create parameter' }).click()
      const form = page.locator('form#arg-form')
      await form
        .getByRole('textbox', { name: 'Variable name' })
        .fill('wheelSize')
      await expect(form).toHaveAttribute('data-can-submit', 'true')
      await cmdBar.continue()
      await expect.poll(readWheel).toContain('wheelSize = 5')
      await expect(readWheel()).resolves.toContain('length = 9mm')
      await expect(fs.readFile(mainPath, 'utf8')).resolves.toBe(originalMain)

      await original.getByTitle('Unlock and follow selected file').click()
      await expect(filenames).toHaveText(['wheel.kcl', 'wheel.kcl'])
      await expect(hub).toBeEnabled({ timeout: 45_000 })
      await page
        .getByRole('treeitem', { name: 'main.kcl', exact: true })
        .click()
      await expect(assembly).toBeEnabled({ timeout: 45_000 })
      await expect(hub).toHaveCount(0)
    }
  )

  test('User can go to definition and go to function definition', async ({
    fs,
    homePage,
    scene,
    editor,
    toolbar,
    cmdBar,
    folderSetupFn,
  }) => {
    await folderSetupFn(async (dir) => {
      const bracketDir = await fs.join(dir, 'test-sample')
      await fs.mkdir(bracketDir, { recursive: true })
      await fs.writeFile(
        await fs.join(bracketDir, 'main.kcl'),
        new TextEncoder().encode(FEATURE_TREE_EXAMPLE_CODE)
      )
    })

    await test.step('setup test', async () => {
      await homePage.expectState({
        projectCards: [
          {
            title: 'test-sample',
            fileCount: 1,
          },
        ],
        sortBy: 'last-modified-desc',
      })
      await homePage.openProject('test-sample')
      await scene.connectionEstablished()
      await scene.settled()
    })

    async function testViewSource({
      operationName,
      operationIndex,
      expectedActiveLine,
    }: {
      operationName: string
      operationIndex: number
      expectedActiveLine: string
    }) {
      await test.step(`Go to definition of the ${operationName}`, async () => {
        await toolbar.viewSourceOnOperation(operationName, operationIndex)
        await editor.expectState({
          highlightedCode: '',
          diagnostics: [],
          activeLines: [expectedActiveLine],
        })
        await expect(
          editor.activeLine.first(),
          `${operationName} code should be scrolled into view`
        ).toBeVisible()
      })
    }

    await testViewSource({
      operationName: 'plane001',
      operationIndex: 0,
      expectedActiveLine: 'plane001 = offsetPlane(XY, offset = 10)',
    })
    await testViewSource({
      operationName: 'extrude001',
      operationIndex: 0,
      expectedActiveLine: 'extrude001 = extrude(sketch002, length = 10)',
    })
    await testViewSource({
      operationName: 'revolve001',
      operationIndex: 0,
      expectedActiveLine: 'revolve001 = revolve(sketch001, axis = X)',
    })
    await testViewSource({
      operationName: 'triangle Function call',
      operationIndex: 0,
      expectedActiveLine: 'triangle()',
    })

    await test.step('Double-click the definition to open its KCL', async () => {
      const definition = toolbar.featureTreePane.getByRole('button', {
        name: 'triangle Function definition',
        exact: true,
      })
      await definition.dblclick()
      await editor.expectActiveLinesToBe(['export fn triangle() {'])
      await expect(editor.activeLine.first()).toBeVisible()
    })

    await test.step('Go to definition on the triangle function', async () => {
      await toolbar.goToDefinitionOnOperation('triangle Function call', 0)
      await editor.expectState({
        highlightedCode: '',
        diagnostics: [],
        activeLines: ['export fn triangle() {'],
      })
      await expect(
        editor.activeLine.first(),
        'Triangle function definition should be scrolled into view'
      ).toBeVisible()
    })
  })

  test('Set appearance menu works on function-created bodies', async ({
    fs,
    homePage,
    scene,
    toolbar,
    modelingDialog,
    page,
    editor,
    folderSetupFn,
  }) => {
    await folderSetupFn(async (dir) => {
      const sampleDir = await fs.join(dir, 'test-sample')
      await fs.mkdir(sampleDir, { recursive: true })
      await fs.writeFile(
        await fs.join(sampleDir, 'main.kcl'),
        new TextEncoder().encode(FEATURE_TREE_FUNCTION_BODY_APPEARANCE_CODE)
      )
    })

    await homePage.expectState({
      projectCards: [
        {
          title: 'test-sample',
          fileCount: 1,
        },
      ],
      sortBy: 'last-modified-desc',
    })
    await homePage.openProject('test-sample')
    await scene.settled()
    await toolbar.openFeatureTreePane()

    const cylinderOperation = toolbar.featureTreePane.getByRole('button', {
      name: 'test Function call · cylinder()',
      exact: true,
    })
    await expect(cylinderOperation).toBeVisible()
    await cylinderOperation.click({ button: 'right' })

    const setAppearanceMenuItem = page.getByTestId(
      'context-menu-set-appearance'
    )
    await expect(setAppearanceMenuItem).toBeVisible()
    await expect(setAppearanceMenuItem).toBeEnabled()
    await setAppearanceMenuItem.click()

    await modelingDialog.selection('Objects').click()

    await expect(modelingDialog.input('color')).toBeVisible()

    // Fill color, submit, and verify code updated
    await modelingDialog.input('color').fill('#00ff00')

    await expect(modelingDialog.submitButton).toBeEnabled()
    await modelingDialog.submit()
    await scene.settled()
    await editor.expectEditor.toContain('appearance(test, color = "#00ff00")')
  })

  test('User can hide and unhide bodies and helix from panes', async ({
    context,
    homePage,
    scene,
    editor,
    toolbar,
    cmdBar,
    page,
    fs,
    folderSetupFn,
  }) => {
    await folderSetupFn(async (dir) => {
      const sampleDir = await fs.join(dir, 'test-sample')
      await fs.mkdir(sampleDir, { recursive: true })
      await fs.writeFile(
        await fs.join(sampleDir, 'main.kcl'),
        new TextEncoder().encode(FEATURE_TREE_VISIBILITY_CODE)
      )
    })

    await test.step('setup test', async () => {
      await homePage.expectState({
        projectCards: [
          {
            title: 'test-sample',
            fileCount: 1,
          },
        ],
        sortBy: 'last-modified-desc',
      })
      await homePage.openProject('test-sample')
      await editor.expectEditor.toContain('hidden001 = hide', {
        timeout: 15_000,
      })
      await scene.settled()
      await toolbar.closePane(DefaultLayoutPaneID.Debug)
      await toolbar.openFeatureTreePane()
      await openPane(page, 'bodies')
    })

    const bodiesPane = paneRegion(page, 'bodies')

    await test.step('Verify both bodies are hidden', async () => {
      await expect(bodiesPane).toBeVisible({ timeout: 15_000 })
      const bodyToggles = bodiesPane.getByTestId(
        'feature-tree-visibility-toggle'
      )
      await expect(bodyToggles).toHaveCount(2, { timeout: 15_000 })
      for (let i = 0; i < 2; i++) {
        await expect(
          bodyToggles.nth(i).locator('svg[aria-label="eye crossed out"]')
        ).toBeVisible()
      }
    })

    await test.step('Unhide cylinder from the bodies pane', async () => {
      const bodyToggles = bodiesPane.getByTestId(
        'feature-tree-visibility-toggle'
      )
      await scene.waitForExecutionDoneAfter(() => bodyToggles.first().click())
    })

    await test.step('Verify only extrude001 is still hidden after execution', async () => {
      await editor.expectEditor.toContain(/hide\(\s*\[\s*extrude001\s*\]\s*\)/)
      const bodyToggles = bodiesPane.getByTestId(
        'feature-tree-visibility-toggle'
      )
      await expect(
        bodyToggles.first().locator('svg[aria-label="eye crossed out"]')
      ).toHaveCount(0)
      await expect(
        bodyToggles.nth(1).locator('svg[aria-label="eye crossed out"]')
      ).toBeVisible()
    })

    await test.step('Hide helix001 from the Feature Tree', async () => {
      const helixButton = await toolbar.getFeatureTreeOperation('helix001', 0)
      const helixRow = helixButton.locator('..')
      await helixRow.hover()
      await scene.waitForExecutionDoneAfter(() =>
        helixRow.getByTestId('feature-tree-visibility-toggle').click()
      )
    })

    await test.step('Verify helix001 is hidden via KCL', async () => {
      await editor.expectEditor.toContain(/hide\(\s*(?:\[\s*)?helix001/)
    })

    await test.step('Hide cylinder again from the bodies pane', async () => {
      const bodyRow = bodiesPane.getByRole('button', { name: 'Body 1' })
      const bodyToggle = bodyRow
        .locator('..')
        .getByTestId('feature-tree-visibility-toggle')
      await bodyRow.hover()
      await scene.waitForExecutionDoneAfter(() => bodyToggle.click())
      await scene.settled()
    })

    await test.step('Verify cylinder is hidden via standalone hide(cylinder)', async () => {
      await editor.expectEditor.toContain(/hide\(\s*cylinder\s*\)/)
    })
  })

  test(`User can edit an extrude operation from the feature tree`, async ({
    fs,
    homePage,
    scene,
    editor,
    toolbar,
    cmdBar,
    modelingDialog,
    folderSetupFn,
  }) => {
    const initialInput = '23'
    const initialCode = `sketch001 = startSketchOn(XZ)
      |> circle(center = [0, 0], radius = 5)
      renamedExtrude = extrude(sketch001, length = ${initialInput})`
    const newParameterName = 'length001'
    const expectedCode = `${newParameterName} = 23
    sketch001 = startSketchOn(XZ)
      |> circle(center = [0, 0], radius = 5)
            renamedExtrude = extrude(sketch001, length = ${newParameterName})`
    const editedParameterValue = '23 * 2'

    await folderSetupFn(async (dir) => {
      const testDir = await fs.join(dir, 'test-sample')
      await fs.mkdir(testDir, { recursive: true })
      await fs.writeFile(
        await fs.join(testDir, 'main.kcl'),
        new TextEncoder().encode(initialCode)
      )
    })

    await test.step('setup test', async () => {
      await homePage.expectState({
        projectCards: [
          {
            title: 'test-sample',
            fileCount: 1,
          },
        ],
        sortBy: 'last-modified-desc',
      })
      await homePage.openProject('test-sample')
      await scene.settled()
      await toolbar.openFeatureTreePane()
    })

    await test.step('Double click on the extrude operation', async () => {
      await (await toolbar.getFeatureTreeOperation('renamedExtrude', 0))
        .first()
        .dblclick()
      await editor.expectState({
        highlightedCode: '',
        diagnostics: [],
        activeLines: [
          `renamedExtrude = extrude(sketch001, length = ${initialInput})`,
        ],
      })

      await expect(modelingDialog.input('length')).toHaveText(initialInput)
    })

    await test.step('Add a parameter for distance argument and submit', async () => {
      await expect(modelingDialog.input('length')).toBeVisible()
      await modelingDialog.variableCheckbox('length').click()

      await expect(modelingDialog.submitButton).toBeEnabled()
      await scene.waitForExecutionDoneAfter(() => modelingDialog.submit())
      await editor.expectState({
        highlightedCode: '',
        diagnostics: [],
        activeLines: [
          `renamedExtrude = extrude(sketch001, length = ${newParameterName})`,
        ],
      })
      await editor.expectEditor.toContain(expectedCode, {
        shouldNormalise: true,
      })
    })

    await test.step('Edit the parameter via the feature tree', async () => {
      const parameter = await toolbar.getFeatureTreeOperation('length001', 0)
      await parameter.dblclick()
      await cmdBar.expectState({
        commandName: 'Edit parameter',
        currentArgKey: 'value',
        currentArgValue: '23',
        headerArguments: {
          Name: newParameterName,
          Value: '23',
        },
        stage: 'arguments',
        highlightedHeaderArg: 'value',
      })
      await cmdBar.argumentInput
        .locator('[contenteditable]')
        .fill(editedParameterValue)
      await cmdBar.progressCmdBar()
      await cmdBar.expectState({
        stage: 'review',
        commandName: 'Edit parameter',
        headerArguments: {
          Name: newParameterName,
          Value: '46', // Shows calculated result
        },
      })
      await scene.waitForExecutionDoneAfter(() => cmdBar.progressCmdBar())
      await editor.expectEditor.toContain(editedParameterValue)
    })

    await test.step('Edit the parameter value in the editor', async () => {
      await scene.waitForExecutionDoneAfter(() =>
        editor.replaceCodeByTyping(editedParameterValue, '42')
      )
      await editor.expectEditor.toContain('= 42')
      // The parameter value should be updated in the feature tree.
      const operationButton = await toolbar.getFeatureTreeOperation(
        'length001',
        0
      )
      await expect(operationButton.getByTestId('value-detail')).toContainText(
        '42'
      )
    })
  })
  test(`User can edit an offset plane operation from the feature tree`, async ({
    fs,
    homePage,
    scene,
    editor,
    toolbar,
    modelingDialog,
    folderSetupFn,
  }) => {
    const testCode = (value: string) =>
      `p1 = offsetPlane(XY, offset = ${value})`
    const initialInput = '10'
    const initialCode = testCode(initialInput)
    const newInput = '5 + 10'
    const expectedCode = testCode(newInput)
    await folderSetupFn(async (dir) => {
      const testDir = await fs.join(dir, 'test-sample')
      await fs.mkdir(testDir, { recursive: true })
      await fs.writeFile(
        await fs.join(testDir, 'main.kcl'),
        new TextEncoder().encode(initialCode)
      )
    })

    await test.step('setup test', async () => {
      await homePage.expectState({
        projectCards: [
          {
            title: 'test-sample',
            fileCount: 1,
          },
        ],
        sortBy: 'last-modified-desc',
      })
      await homePage.openProject('test-sample')
      await scene.settled()
      await toolbar.openFeatureTreePane()
    })

    await test.step('Double click on the offset plane operation', async () => {
      const opButton = await toolbar.getFeatureTreeOperation('p1', 0)
      await opButton.dblclick()
      await editor.expectState({
        highlightedCode: '',
        diagnostics: [],
        activeLines: [initialCode],
      })
      await expect(modelingDialog.input('offset')).toHaveText(initialInput)
    })

    await test.step('Edit the offset argument and submit', async () => {
      await expect(modelingDialog.input('offset')).toBeVisible()
      await modelingDialog.input('offset').fill(newInput)

      await expect(modelingDialog.submitButton).toBeEnabled()
      await modelingDialog.submit()
      await editor.expectState({
        highlightedCode: '',
        diagnostics: [],
        activeLines: [expectedCode],
      })
    })
  })

  test(`Delete sketch on offset plane and all profiles from feature tree`, async ({
    fs,
    page,
    homePage,
    scene,
    editor,
    toolbar,
    cmdBar,
    folderSetupFn,
  }) => {
    const beforeKclCode = `plane001 = offsetPlane(XY, offset = 5)
sketch001 = startSketchOn(plane001)
profile001 = circle(sketch001, center = [0, 20], radius = 12)
profile002 = startProfile(sketch001, at = [0, 7.25])
  |> xLine(length = 13.3)
profile003 = startProfile(sketch001, at = [0, -4.93])
  |> line(endAbsolute = [-5.56, 0])`
    await folderSetupFn(async (dir) => {
      const testProject = await fs.join(dir, 'test-sample')
      await fs.mkdir(testProject, { recursive: true })
      await fs.writeFile(
        await fs.join(testProject, 'main.kcl'),
        new TextEncoder().encode(beforeKclCode)
      )
    })
    const pointOnPlane = { x: 650, y: 350 }

    await homePage.openProject('test-sample')
    await scene.settled()

    await test.step(`Verify we see the sketch`, async () => {
      // Local regions are picking-only; verify the rendered sketch outline.
      await expect
        .poll(
          async () => {
            const point = (await scene.getProjectedEntities()).filter(
              (e) => e.kind === 'edge' && e.visible
            )[0]
            if (!point) return false
            const pixels = await getPixelRGBs(page)(point, 3)
            // Sketch-line output differs between the WebGPU and WebGL backends.
            const colors = [
              [205, 206, 208],
              [242, 243, 245],
            ]
            return pixels.some((pixel) =>
              colors.some((color) =>
                pixel.every(
                  (channel, index) => Math.abs(channel - color[index]) < 10
                )
              )
            )
          },
          { timeout: 10000 }
        )
        .toBe(true)
    })

    await test.step('Delete sketch via feature tree selection', async () => {
      const operationButton = await toolbar.getFeatureTreeOperation('Sketch', 0)
      await operationButton.click({ button: 'left' })
      await page.keyboard.press('Delete')
      await expect
        .poll(
          async () =>
            (await scene.getProjectedEntities()).filter(
              (e) => e.kind === 'edge'
            ).length
        )
        .toBe(0)
      await scene.expectPixelColor([86, 86, 86], pointOnPlane, 10)
    })

    await test.step(`Verify the code changed`, async () => {
      await editor.expectEditor.toContain('plane001 =')
      await editor.expectEditor.not.toContain('sketch001 =')
      await editor.expectEditor.not.toContain('profile002 = ')
    })

    await test.step(`Delete the remaining plane via feature tree`, async () => {
      const operationButton = await toolbar.getFeatureTreeOperation(
        'plane001',
        0
      )
      await operationButton.click({ button: 'left' })
      await page.keyboard.press('Delete')

      // Verify the plane code is gone, and https://github.com/KittyCAD/modeling-app/issues/5988 is fixed.
      await editor.expectEditor.not.toContain('plane001 =')
    })
  })
})

import {
  projectHistoryButtons,
  readEditorCode,
} from '@e2e/playwright/lib/editorTestUtils'
import { expect, test } from '@e2e/playwright/zoo-test'

test(
  'Renders a function edit with auto-render off, cancels a draft, and undoes the edit',
  { tag: ['@web', '@localRenderer'] },
  async ({
    page,
    fs,
    folderSetupFn,
    homePage,
    scene,
    toolbar,
    modelingDialog,
  }) => {
    const definition = `@settings(kclVersion = 3.0)
@(feature_tree = true)
export fn makePost(height, doubled, caption) {
  profile = sketch(on = XY) {
    circle1 = circle(start = [var 5mm, var 0mm], center = [var 0mm, var 0mm])
  }
  face = region(point = [0mm, 0mm], sketch = profile)
  return extrude(face, length = if doubled { height * 2 } else { height })
}
`
    const code = `@settings(kclVersion = 3.0)
import makePost from "post.kcl"
fn helper(size) { return size }
height = 10mm
caption = "start"
// Keep the café 🏢 and the caller's formatting.
pillar = makePost(height, doubled  = false, caption)
later = 50mm
`
    let projectDir = ''
    await folderSetupFn(async (dir) => {
      projectDir = await fs.join(dir, 'function-edit')
      await fs.mkdir(projectDir, { recursive: true })
      await fs.writeFile(
        await fs.join(projectDir, 'main.kcl'),
        new TextEncoder().encode(code)
      )
      await fs.writeFile(
        await fs.join(projectDir, 'post.kcl'),
        new TextEncoder().encode(definition)
      )
    })
    await homePage.openProject('function-edit')
    await scene.settled()
    const setAutoRender = (enabled: boolean) =>
      page.evaluate((value) => {
        const settings = window.app.settings.get()
        const autoRender = Object.entries(settings.textEditor).find(
          ([name]) => name === 'automaticallyRender'
        )?.[1]
        if (!autoRender) throw new Error('Missing Automatically Render setting')
        autoRender.user = value
        window.app.settings.send({ type: 'Set all settings', settings })
      }, enabled)
    const original = await readEditorCode(page)
    const mainPath = await fs.join(projectDir, 'main.kcl')
    const definitionPath = await fs.join(projectDir, 'post.kcl')
    const operation = await toolbar.getFeatureTreeOperation('pillar', 0)
    const { undo } = projectHistoryButtons(page)

    await operation.dblclick()
    await expect(modelingDialog.locator).toHaveAttribute(
      'aria-label',
      'Edit makePost'
    )
    await expect(modelingDialog.input('height')).toHaveText('height')
    await expect(modelingDialog.submitButton).toBeEnabled()
    await expect(
      modelingDialog.locator.getByText("Can't calculate")
    ).toHaveCount(0)
    await expect(undo).toBeDisabled()
    await modelingDialog.submit()
    expect(await readEditorCode(page)).toBe(original)
    expect(await fs.readFile(mainPath, { encoding: 'utf-8' })).toBe(code)
    await expect(undo).toBeDisabled()

    await setAutoRender(false)
    await operation.dblclick()
    await modelingDialog.fillInput('height', '24mm / (1 + 1)')
    await modelingDialog.fillInput('doubled', 'true')
    await modelingDialog.fillInput('caption', '"XY"')
    await expect(modelingDialog.submitButton).toBeEnabled()
    await expect(
      modelingDialog.locator.getByText("Can't calculate")
    ).toHaveCount(0)
    await scene.waitForExecutionDoneAfter(() => modelingDialog.submit())
    const edited = code.replace(
      'makePost(height, doubled  = false, caption)',
      'makePost(height = 24mm / (1 + 1), doubled  = true, caption = "XY")'
    )
    await expect.poll(() => readEditorCode(page)).toBe(edited)
    await expect
      .poll(() => fs.readFile(mainPath, { encoding: 'utf-8' }))
      .toBe(edited)

    await operation.dblclick()
    await expect(modelingDialog.input('height')).toHaveText('24mm / (1 + 1)')
    await expect(modelingDialog.input('caption')).toHaveText('"XY"')
    await setAutoRender(true)
    await modelingDialog.fillInput('caption', '[1, 2]')
    await modelingDialog.submitButton.click()
    await expect(modelingDialog.locator.getByRole('alert')).toContainText(
      'number, boolean, or string'
    )
    expect(await readEditorCode(page)).toBe(edited)
    await modelingDialog.fillInput('caption', '"XY"')
    await modelingDialog.fillInput('height', 'helper(size = 20mm, typo = 1)')
    await modelingDialog.submitButton.click()
    await expect(modelingDialog.locator.getByRole('alert')).toContainText(
      '`typo` is not an argument'
    )
    expect(await readEditorCode(page)).toBe(edited)
    await modelingDialog.fillInput('height', 'later')
    await modelingDialog.submitButton.click()
    await expect(modelingDialog.locator.getByRole('alert')).toContainText(
      'later'
    )
    expect(await readEditorCode(page)).toBe(edited)
    await modelingDialog.fillInput('height', '99mm +')
    await expect(modelingDialog.submitButton).toBeDisabled()
    await expect(
      modelingDialog.locator.getByText("Can't calculate")
    ).toBeVisible()
    await modelingDialog.cancelButton.click()
    await expect(modelingDialog.locator).not.toBeAttached()
    expect(await readEditorCode(page)).toBe(edited)
    await expect
      .poll(() => fs.readFile(mainPath, { encoding: 'utf-8' }))
      .toBe(edited)

    await scene.waitForExecutionDoneAfter(() => undo.click())
    expect(await readEditorCode(page)).toBe(original)
    await expect
      .poll(() => fs.readFile(mainPath, { encoding: 'utf-8' }))
      .toBe(code)
    expect(await fs.readFile(definitionPath, { encoding: 'utf-8' })).toBe(
      definition
    )
    await operation.dblclick()
    await expect(modelingDialog.input('height')).toHaveText('height')
    await expect(modelingDialog.input('doubled')).toHaveText('false')
    await expect(modelingDialog.input('caption')).toHaveText('caption')
    await modelingDialog.cancelButton.click()
  }
)

test(
  'Restores a hidden function call after manual render following Undo',
  { tag: ['@web', '@localRenderer'] },
  async ({
    page,
    fs,
    folderSetupFn,
    homePage,
    scene,
    toolbar,
    modelingDialog,
  }) => {
    const code = `@settings(kclVersion = 3.0)
profile = sketch(on = XY) {
  circle1 = circle(center = [0mm, 0mm], start = [5mm, 0mm])
}
face = region(point = [0mm, 0mm], sketch = profile)
@(feature_tree = true)
fn maybePost(enabled) {
  return if enabled { extrude(face, length = 10mm) } else { 0 }
}
pillar = maybePost(enabled = true)
`
    await folderSetupFn(async (dir) => {
      const projectDir = await fs.join(dir, 'function-edit-manual-render')
      await fs.mkdir(projectDir, { recursive: true })
      await fs.writeFile(
        await fs.join(projectDir, 'main.kcl'),
        new TextEncoder().encode(code)
      )
    })
    await homePage.openProject('function-edit-manual-render')
    await scene.settled()
    const setAutoRender = (enabled: boolean) =>
      page.evaluate((value) => {
        const settings = window.app.settings.get()
        const autoRender = Object.entries(settings.textEditor).find(
          ([name]) => name === 'automaticallyRender'
        )?.[1]
        if (!autoRender) throw new Error('Missing Automatically Render setting')
        autoRender.user = value
        window.app.settings.send({ type: 'Set all settings', settings })
      }, enabled)
    await setAutoRender(false)
    const operation = await toolbar.getFeatureTreeOperation('pillar', 0)
    const functionCall = toolbar.featureTreePane.getByRole('button', {
      name: /^pillar Function call/,
    })
    await expect(functionCall).toBeVisible()
    await operation.dblclick()
    await modelingDialog.fillInput('enabled', 'false')
    await scene.waitForExecutionDoneAfter(() => modelingDialog.submit())
    await expect.poll(() => readEditorCode(page)).toContain('enabled = false')
    await expect(functionCall).toHaveCount(0)

    const { undo } = projectHistoryButtons(page)
    await undo.click()
    await expect.poll(() => readEditorCode(page)).toBe(code)
    await expect(functionCall).toHaveCount(0)

    await page.locator('.cm-content').first().click()
    await scene.waitForExecutionDoneAfter(() =>
      page.keyboard.press('ControlOrMeta+Enter')
    )
    await expect(functionCall).toBeVisible()
    await setAutoRender(true)
  }
)

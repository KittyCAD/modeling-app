import { projectHistoryButtons } from '@e2e/playwright/lib/editorTestUtils'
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
    editor,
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
caption = "original"
// Keep the caller's parameters.
pillar = makePost(height, doubled = false, caption)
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
    const readEditorCode = () =>
      page.evaluate(() =>
        window.app.singletons.kclManager.editorView.state.doc.toString()
      )
    const original = await readEditorCode()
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
    expect(await readEditorCode()).toBe(original)
    expect(await fs.readFile(mainPath, { encoding: 'utf-8' })).toBe(code)
    await expect(undo).toBeDisabled()

    await page.evaluate(() =>
      window.app.singletons.kclManager.setEditorAutomaticallyRender(false)
    )
    await operation.dblclick()
    await modelingDialog.fillInput('height', '6mm + 6mm')
    await modelingDialog.fillInput('doubled', 'true')
    await modelingDialog.fillInput('caption', '"edited"')
    await expect(modelingDialog.submitButton).toBeEnabled()
    await expect(
      modelingDialog.locator.getByText("Can't calculate")
    ).toHaveCount(0)
    await scene.waitForExecutionDoneAfter(() => modelingDialog.submit())
    await page.evaluate(() =>
      window.app.singletons.kclManager.setEditorAutomaticallyRender(true)
    )
    await editor.expectEditor.toContain('height = 6mm + 6mm')
    await editor.expectEditor.toContain('height = 10mm')
    await editor.expectEditor.toContain('doubled = true')
    await editor.expectEditor.toContain('caption = "edited"')
    await editor.expectEditor.toContain("// Keep the caller's parameters.")
    const edited = await readEditorCode()
    await expect
      .poll(() => fs.readFile(mainPath, { encoding: 'utf-8' }))
      .toBe(edited)

    await operation.dblclick()
    await expect(modelingDialog.input('height')).toHaveText('6mm + 6mm')
    await modelingDialog.fillInput('height', 'helper(size = 20mm, typo = 1)')
    await modelingDialog.submitButton.click()
    await expect(modelingDialog.locator.getByRole('alert')).toContainText(
      '`typo` is not an argument'
    )
    expect(await readEditorCode()).toBe(edited)
    await modelingDialog.fillInput('height', 'later')
    await modelingDialog.submitButton.click()
    await expect(modelingDialog.locator.getByRole('alert')).toContainText(
      'later'
    )
    expect(await readEditorCode()).toBe(edited)
    await modelingDialog.fillInput('height', '99mm +')
    await expect(modelingDialog.submitButton).toBeDisabled()
    await expect(
      modelingDialog.locator.getByText("Can't calculate")
    ).toBeVisible()
    await modelingDialog.cancelButton.click()
    await expect(modelingDialog.locator).not.toBeAttached()
    expect(await readEditorCode()).toBe(edited)
    await expect
      .poll(() => fs.readFile(mainPath, { encoding: 'utf-8' }))
      .toBe(edited)

    await scene.waitForExecutionDoneAfter(() => undo.click())
    expect(await readEditorCode()).toBe(original)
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

import { expect, test } from '@e2e/playwright/zoo-test'

for (const treatment of ['fillet', 'chamfer'] as const) {
  test(
    `annotates a ${treatment} face selected in the feature tree`,
    { tag: '@web' },
    async ({
      page,
      homePage,
      scene,
      editor,
      toolbar,
      cmdBar,
      modelingDialog,
    }) => {
      const code = `@settings(defaultLengthUnit = mm, kclVersion = 3.0)
profile = sketch(on = XY) {
  bottom = line(start = [0mm, 0mm], end = [10mm, 0mm])
  right = line(start = [10mm, 0mm], end = [10mm, 10mm])
  top = line(start = [10mm, 10mm], end = [0mm, 10mm])
  left = line(start = [0mm, 10mm], end = [0mm, 0mm])
}
box = region(point = [5mm, 5mm], sketch = profile)
extrude001 = extrude(box, length = 10mm, tagEnd = $capEnd001)
${treatment}001 = ${treatment}(
  extrude001,
  ${treatment === 'fillet' ? 'radius' : 'length'} = 1mm,
  edges = [{ sideFaces = [extrude001.sketch.tags.bottom, extrude001.faces.capEnd001] }],
)`
      await page.setBodyDimensions({ width: 1200, height: 800 })
      await homePage.goToModelingScene()
      await scene.settled()
      await editor.openPane()
      await scene.waitForExecutionDoneAfter(() => editor.replaceCode('', code))
      await scene.settled()
      await toolbar.openFeatureTreePane()
      await toolbar.featureTreePane
        .getByRole('button', { name: new RegExp(`${treatment}001`) })
        .first()
        .click()
      await expect(toolbar.selectionStatus).toContainText('1 face')
      await cmdBar.openCmdBar()
      await page.getByPlaceholder('Search commands').fill('GDT Annotation')
      await page.keyboard.press('Enter')
      await modelingDialog.input('annotation').fill('Treatment face')
      await scene.waitForExecutionDoneAfter(() => modelingDialog.submit())
      await scene.settled()
      await editor.expectEditor.toContain('gdt::annotation(')
      const source = await editor.getCurrentCode()
      expect(source.slice(source.indexOf('gdt::annotation('))).toContain(
        'faces = ['
      )
      await expect(page.locator('.cm-lint-marker-error')).toHaveCount(0)
    }
  )
}

test(
  'selecting a gdt call selects every annotation it made',
  { tag: '@web' },
  async ({ page, homePage, scene, editor, toolbar }) => {
    // gdt::flatness makes one frame per face.
    const code = `@settings(defaultLengthUnit = mm, kclVersion = 3.0)
profile = sketch(on = XY) {
  bottom = line(start = [0mm, 0mm], end = [150mm, 0mm])
  right = line(start = [150mm, 0mm], end = [150mm, 40mm])
  top = line(start = [150mm, 40mm], end = [0mm, 40mm])
  left = line(start = [0mm, 40mm], end = [0mm, 0mm])
}
box = region(point = [75mm, 20mm], sketch = profile)
extrude001 = extrude(box, length = 20mm, tagEnd = $capEnd001)
gdt::flatness(faces = [capEnd001, box.tags.right], tolerance = 0.1mm, framePosition = [20, 20], framePlane = XZ)
gdt::datum(face = box.tags.bottom, name = "A", framePosition = [-20, 20], framePlane = XZ)`
    await page.setBodyDimensions({ width: 1200, height: 800 })
    await homePage.goToModelingScene()
    await scene.settled()
    await editor.openPane()
    await scene.waitForExecutionDoneAfter(() => editor.replaceCode('', code))
    await scene.settled()
    await scene.moveCameraTo(
      { x: 85, y: -400, z: 120 },
      { x: 85, y: 20, z: 20 }
    )
    const codeLine = (text: string) =>
      page.locator('.cm-line').filter({ hasText: text }).first()
    // Code projects related geometry without changing the scene selection.
    const linkedAnnotations = () =>
      scene.streamWrapper.evaluate(
        (element) =>
          element
            .playwrightScene!.selection.correspondence.peek()
            .filter(({ reference }) => reference.type === 'annotation').length
      )
    await codeLine('gdt::flatness').click({ position: { x: 60, y: 6 } })
    await expect.poll(linkedAnnotations).toBe(2)
    // A click in the scene still selects only the frame clicked.
    const [clickTopFrame] = scene.makeMouseHelpers(0.698, 0.445, {
      format: 'ratio',
    })
    await clickTopFrame()
    await expect(toolbar.selectionStatus).toContainText('1 annotation')
    await codeLine('gdt::datum').click({ position: { x: 60, y: 6 } })
    await expect.poll(linkedAnnotations).toBe(1)

    await toolbar.openFeatureTreePane()
    await toolbar.featureTreePane
      .getByRole('button', { name: /Flatness/ })
      .first()
      .click()
    await expect(toolbar.selectionStatus).toContainText('2 annotations')
  }
)

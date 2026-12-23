import { expect, test } from '@e2e/playwright/zoo-test'

test.describe('Debug pane', { tag: '@desktop' }, () => {
  test('Artifact IDs in the artifact graph are stable across code edits', async ({
    page,
    scene,
    homePage,
    editor: editorFixture,
    debug: debugFixture,
  }) => {
    const code = `sketch001 = startSketchOn(XZ)
    |> startProfile(at = [0, 0])
  `

    await page.setBodyDimensions({ width: 1200, height: 500 })

    const tree = page.getByTestId('debug-feature-tree')
    const segment = tree.locator('li', {
      hasText: 'segIds:',
      hasNotText: 'paths:',
    })

    await test.step('Test setup', async () => {
      await homePage.goToModelingScene()
      await editorFixture.openPaneAndRevealCode()
      await debugFixture.open()
      // Set the code in the code editor.
      await scene.waitForExecutionDoneAfter(() =>
        editorFixture.replaceCode('', code)
      )
      // Scroll to the artifact graph.
      await tree.scrollIntoViewIfNeeded()
      // Expand the artifact graph.
      await tree.getByText('Artifact Graph').click()
      // Just expanded the details, making the element taller, so scroll again.
      await tree.getByText('plane').first().scrollIntoViewIfNeeded()
    })
    await test.step('Move cursor to the bottom of the code editor', async () => {
      // Focus on the code editor.
      await editorFixture.codeContent.click()
      await page.keyboard.press('ControlOrMeta+End')
    })
    let lastSegmentText = (await segment.textContent()) ?? ''
    // TODO: if you type all the code at once without delay (or paste it in)
    // the initial segment artifact ID is different. This appears to be niche bug
    // that is being sidestepped in this test until https://github.com/KittyCAD/modeling-app/issues/9609 is addressed.
    await test.step('Enter a line', async () => {
      await page.keyboard.insertText('|> line(end = [1, 1])')
    })
    await expect(segment).not.toHaveText(lastSegmentText)
    // The artifact ID should include a UUID.
    const uuidRegexp =
      /[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/
    await expect(segment).toHaveText(uuidRegexp)
    const uuid = ((await segment.textContent()) ?? '').match(uuidRegexp)?.[0]
    if (!uuid) throw new Error('The first line has no segment ID')

    await test.step('Enter another line', async () => {
      lastSegmentText = (await segment.textContent()) ?? ''
      await page.keyboard.insertText('\n|> line(end = [2, 2])')
    })

    // Expect the artifact IDs to be changed (by adding another),
    await expect(segment).not.toHaveText(lastSegmentText)
    // but still contain the stable first ID.
    await expect(segment).toContainText(uuid)
  })
})

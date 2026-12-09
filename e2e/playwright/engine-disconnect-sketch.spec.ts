import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'

import { DefaultLayoutPaneID } from '@src/lib/layout'

import { isolateViteHmr } from '@e2e/playwright/lib/offline'
import { expect, test } from '@e2e/playwright/zoo-test'

test(
  'enters a local sketch without reconnecting and reconnects on exit',
  { tag: ['@web', '@browsers', '@localRenderer'] },
  async ({ editor, homePage, page, scene, toolbar }) => {
    await isolateViteHmr(page.context())
    let sessions = 0
    page.on('websocket', (socket) => {
      if (new URL(socket.url()).pathname === '/ws/modeling/commands') sessions++
    })
    const waitForIdle = () =>
      expect
        .poll(() =>
          page.evaluate(() =>
            window.engineCommandManager.localSceneDisconnected.peek()
          )
        )
        .toBe(true)

    await homePage.goToModelingScene()
    await editor.openPane()
    await scene.waitForExecutionDoneAfter(() =>
      editor.replaceCode(
        '',
        `@settings(kclVersion = "3.0-preview", experimentalFeatures = allow)
profile = sketch(on = XY) {
  a = line(start = [var 0mm, var 0mm], end = [var 20mm, var 0mm])
}
`
      )
    )
    await waitForIdle()
    const beforeEdit = sessions
    await toolbar.openFeatureTreePane()
    await page.getByRole('button', { name: 'profile', exact: true }).dblclick()
    await expect(toolbar.exitSketchBtn).toBeEnabled()
    expect(sessions).toBe(beforeEdit)
    await toolbar.exitSketchBtn.click()
    await expect(toolbar.exitSketchBtn).toBeHidden()
    await expect.poll(() => sessions).toBe(beforeEdit + 1)
    await waitForIdle()

    const beforeNewSketch = sessions
    await page.keyboard.press('Escape')
    await toolbar.startSketchBtn.click()
    await page.getByRole('button', { name: /Front plane/ }).click()
    await expect(toolbar.exitSketchBtn).toBeEnabled()
    expect(sessions).toBe(beforeNewSketch)
    await toolbar.exitSketchBtn.click()
    await expect(toolbar.exitSketchBtn).toBeHidden()
    await expect.poll(() => sessions).toBe(beforeNewSketch + 1)
  }
)

for (const target of ['new face sketch', 'faceSketch', 'planeSketch']) {
  test(
    `opens ${target} offline after restoring a cached file`,
    { tag: ['@web', '@browsers', '@localRenderer'] },
    async ({ fileTree, folderSetupFn, fs, homePage, page, scene, toolbar }) => {
      await isolateViteHmr(page.context())
      await folderSetupFn(async (directory) => {
        const project = await fs.join(directory, 'cache-sketch-face')
        await fs.mkdir(project, { recursive: true })
        for (const name of ['main.kcl', 'dimensions.kcl', 'other.kcl']) {
          const source = await readFile(
            resolve(`e2e/playwright/fixtures/compact-sketch-stress/${name}`)
          )
          await fs.writeFile(await fs.join(project, name), source)
        }
      })
      let sessions = 0
      page.on('websocket', (socket) => {
        if (new URL(socket.url()).pathname === '/ws/modeling/commands')
          sessions++
      })
      const waitForIdle = () =>
        expect
          .poll(() =>
            page.evaluate(() =>
              window.engineCommandManager.localSceneDisconnected.peek()
            )
          )
          .toBe(true)
      await homePage.openProject('cache-sketch-face')
      await waitForIdle()
      const bytes = await page.evaluate(async () => {
        const manager = window.app.project?.executingEditor.value
        const generation = manager?.execState.engineSceneGeneration
        if (!manager || generation == null) throw new Error('No executed scene')
        return await manager.rustContext.cacheLocalSketchScene(
          'compact-check',
          generation
        )
      })
      expect(bytes).toBeGreaterThan(0)
      await toolbar.openPane(DefaultLayoutPaneID.Files)
      await fileTree.openFile('other.kcl')
      await expect.poll(() => sessions).toBe(2)
      await waitForIdle()
      await page.context().setOffline(true)
      await fileTree.openFile('main.kcl')
      await expect
        .poll(() =>
          page.evaluate(
            () =>
              !!window.app.project?.executingEditor.value?.restoredFileViewport
          )
        )
        .toBe(true)

      const cap = await page.evaluate(async () => {
        const manager = window.app.project?.executingEditor.value
        if (!manager) throw new Error('Expected a model editor')
        const sketches = [...manager.artifactGraph.values()].filter(
          (artifact) => artifact.type === 'sketchBlock'
        )
        if (sketches.length !== 2)
          throw new Error('Expected both named stress sketches')
        const ast = await manager.safeParse('probe = shifted(x = 5mm, y = 0mm)')
        if (!ast) throw new Error('Expected expression AST')
        // A small mock evaluation can replace the scratch memory between cache
        // restoration and sketch entry. Its scene IDs cannot seed the sketch.
        const result = await manager.rustContext.evaluateExpression(ast)
        if (!result.variables.probe)
          throw new Error('Restored function did not evaluate')
        return [...manager.artifactGraph.values()].find(
          (artifact) => artifact.type === 'cap' && artifact.subType === 'end'
        )?.id
      })
      if (target === 'new face sketch') {
        expect(cap).toBeTruthy()
        const [clickFace] = await scene.findEntity('bodyFace', cap!)
        await toolbar.startSketchBtn.click()
        await clickFace()
        await expect
          .poll(() =>
            page.evaluate(() =>
              window.app.project?.executingEditor.value?.code.includes(
                'sketch001 = sketch('
              )
            )
          )
          .toBe(true)
      } else {
        await toolbar.openFeatureTreePane()
        await page.getByRole('button', { name: target, exact: true }).dblclick()
      }
      await expect(toolbar.exitSketchBtn).toBeEnabled()
      expect(sessions).toBe(2)
      await page.context().setOffline(false)
      await toolbar.exitSketchBtn.click()
      await expect(toolbar.exitSketchBtn).toBeHidden()
      await expect.poll(() => sessions).toBe(3)
    }
  )
}

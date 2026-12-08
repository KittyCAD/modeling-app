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
    await toolbar.editSketch()
    expect(sessions).toBe(beforeEdit)
    await toolbar.exitSketch()
    await expect.poll(() => sessions).toBe(beforeEdit + 1)
    await waitForIdle()

    const beforeNewSketch = sessions
    await toolbar.startSketchOnDefaultPlane('Front plane')
    await expect(toolbar.exitSketchBtn).toBeEnabled()
    expect(sessions).toBe(beforeNewSketch)
    await toolbar.exitSketch()
    await expect.poll(() => sessions).toBe(beforeNewSketch + 1)
  }
)

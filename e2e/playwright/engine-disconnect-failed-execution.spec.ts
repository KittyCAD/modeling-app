import { isolateViteHmr } from '@e2e/playwright/lib/offline'
import { expect, test } from '@e2e/playwright/zoo-test'

test(
  'disconnects after a failed execution and reconnects for a correction',
  {
    tag: ['@web', '@browsers', '@localRenderer'],
  },
  async ({ editor, homePage, page, scene }) => {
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
    const failing = 'broken = missingValue'
    await editor.replaceCode('', failing)
    await expect
      .poll(() =>
        page.evaluate(() =>
          window.app.project?.executingEditor.value?.hasErrors()
        )
      )
      .toBe(true)
    await waitForIdle()
    const failedSessions = sessions

    await scene.waitForExecutionDoneAfter(() =>
      editor.replaceCode(failing, 'fixedValue = 1')
    )
    await expect.poll(() => sessions).toBe(failedSessions + 1)
    await waitForIdle()
  }
)

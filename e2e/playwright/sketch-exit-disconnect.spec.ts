import { expect, test } from '@e2e/playwright/zoo-test'

test.describe('Sketch exit after disconnect', { tag: '@web' }, () => {
  test.use({ mockApiRoutes: false })

  for (const streamRenderer of [false, true]) {
    test(
      `exits the disposed sketch and can sketch again after reconnect${streamRenderer ? ' @streamRenderer' : ''}`,
      { tag: '@skipLocalEngine' },
      async ({ page, homePage, scene, toolbar }) => {
        await homePage.goToModelingScene()
        await scene.settled()
        await toolbar.startSketchOnDefaultPlane('Top plane')
        await expect(toolbar.exitSketchBtn).toBeEnabled()

        try {
          await page.context().setOffline(true)
          await expect(page.getByTestId('connection-recovery')).toContainText(
            'The network is offline.'
          )
          await expect(toolbar.exitSketchBtn).toBeHidden()
          await expect(scene.streamWrapper).toHaveAttribute(
            'data-connection-state',
            'error'
          )
        } finally {
          await page.context().setOffline(false)
        }

        await scene.settled()
        await expect(toolbar.startSketchBtn).toBeEnabled()
        await toolbar.startSketchOnDefaultPlane('Front plane')
        await expect(toolbar.exitSketchBtn).toBeEnabled()
        await toolbar.exitSketch()
      }
    )
  }
})

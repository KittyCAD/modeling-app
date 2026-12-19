import { expect, test } from '@e2e/playwright/zoo-test'

test.describe('Test network related behaviors', { tag: '@web' }, () => {
  test('the active scene reports a disconnect and recovers when the network returns', async ({
    page,
    homePage,
    toolbar,
    scene,
  }) => {
    await page.setBodyDimensions({ width: 1200, height: 500 })
    await homePage.waitForAuthentication()
    await homePage.goToModelingScene()

    const recovery = page.getByTestId('connection-recovery')
    await expect(toolbar.startSketchBtn).toBeEnabled()
    try {
      await page.context().setOffline(true)
      await expect(scene.streamWrapper).toHaveAttribute(
        'data-connection-state',
        'error'
      )
      await expect(recovery).toContainText('The network is offline.')
    } finally {
      await page.context().setOffline(false)
    }
    await scene.settled()
    await expect(recovery).toBeHidden()
    await expect(toolbar.startSketchBtn).toBeEnabled()
  })
})

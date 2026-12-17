import { circleMove } from '@e2e/playwright/lib/gestures'
import { TEST_COLORS } from '@e2e/playwright/lib/imageAssertions'
import { expect, test } from '@e2e/playwright/zoo-test'
import { DefaultLayoutPaneID } from '@src/lib/layout/configs/default'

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
    await scene.settled()
    const network = { latency: 0, downloadThroughput: -1, uploadThroughput: -1 }
    const recovery = page.getByTestId('connection-recovery')
    await expect(toolbar.startSketchBtn).toBeEnabled()
    try {
      await scene.emulateNetworkConditions({ ...network, offline: true })
      await expect(scene.streamWrapper).toHaveAttribute(
        'data-connection-state',
        'error'
      )
      await expect(recovery).toContainText('The network is offline.')
    } finally {
      await scene.emulateNetworkConditions({ ...network, offline: false })
    }
    await scene.settled()
    await expect(recovery).toBeHidden()
    await expect(toolbar.startSketchBtn).toBeEnabled()
  })

  test(
    'Paused stream restores its camera when the user returns',
    { tag: ['@skipLocalEngine', '@streamRenderer'] },
    async ({ page, homePage, scene, toolbar, editor }) => {
      const dim = { width: 1200, height: 500 }
      await page.setBodyDimensions(dim)

      await test.step('Go to modeling scene', async () => {
        await homePage.goToModelingScene()
        await toolbar.openPane(DefaultLayoutPaneID.Code)
        await editor.replaceCode(
          '',
          `sketch001 = startSketchOn(XY)
profile001 = startProfile(sketch001, at = [0.0, 0.0])
  |> line(end = [10.0, 0])
  |> line(end = [0, 10.0])
  |> close()`
        )
        await scene.settled()
        await page.evaluate(() => {
          window.app.settings.actor.send({
            type: 'set.app.streamIdleMode',
            data: { level: 'user', value: 5_000 },
          })
        })
        // replaceCode re-executes after scene entry; wait for the path artifact.
        await expect
          .poll(() =>
            scene.streamWrapper.evaluate((element) => {
              const manager = element.playwrightScene!.runtime.state.value
              return [...manager.artifactGraph.values()].filter(
                (a) => a.type === 'path'
              ).length
            })
          )
          .toBe(1)
        // Frame the profile itself before testing whether its stream frame freezes.
        await scene.streamWrapper.evaluate(async (element) => {
          const manager = element.playwrightScene!.runtime.state.value
          const profiles = [...manager.artifactGraph.values()]
            .filter((a) => a.type === 'path')
            .map((a) => a.id)
          await element.playwrightScene!.machineInput!.manager.sendSceneCommand(
            {
              type: 'modeling_cmd_req',
              cmd_id: crypto.randomUUID(),
              cmd: {
                type: 'zoom_to_fit',
                object_ids: profiles,
                padding: 0.1,
                animated: false,
              },
            }
          )
        })
        await scene.expectPixelColor(
          TEST_COLORS.GREY,
          { x: dim.width / 2 + dim.width / 100, y: dim.height / 2 },
          15
        )
      })

      await test.step('Verify pausing behavior', async () => {
        await expect(scene.streamWrapper).toHaveAttribute(
          'data-connection-state',
          'idle',
          { timeout: 15000 }
        )
        await expect(page.getByText('Scene paused')).toBeVisible()
        const probe = { x: dim.width / 2, y: dim.height / 2 }
        // Now move the mouse around to unpause!
        await circleMove(page, probe.x, probe.y, 20, 10)

        await scene.settled()
        await scene.expectPixelColor(
          TEST_COLORS.GREY,
          { x: probe.x + dim.width / 100, y: probe.y },
          15
        )
      })
    }
  )
})

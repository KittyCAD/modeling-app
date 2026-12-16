import { circleMove } from '@e2e/playwright/lib/gestures'
import { TEST_COLORS } from '@e2e/playwright/lib/imageAssertions'
import { expect, test } from '@e2e/playwright/zoo-test'
import { DefaultLayoutPaneID } from '@src/lib/layout/configs/default'

test.describe('Test network related behaviors', { tag: '@web' }, () => {
  test('simulate network down and network little widget', async ({
    page,
    homePage,
    toolbar,
    scene,
  }) => {
    const networkToggleConnectedText = page.getByText('Network health (Strong)')
    const networkToggleWeakText = page.getByText('Network health (Ok)')

    await page.setBodyDimensions({ width: 1200, height: 500 })

    await homePage.waitForAuthentication()
    await homePage.goToModelingScene()
    await scene.settled()

    const networkToggle = page.getByTestId(/network-toggle/)

    // This is how we wait until the stream is online
    await expect(toolbar.startSketchBtn).not.toBeDisabled({
      timeout: 15000,
    })

    await expect(networkToggle).toBeVisible()
    await networkToggle.hover()

    const networkPopover = page.locator('[data-testid="network-popover"]')
    await expect(networkPopover).not.toBeVisible()

    // (First check) Expect the network to be up
    await expect(
      networkToggleConnectedText.or(networkToggleWeakText)
    ).toBeVisible()

    // Click the network widget
    await networkToggle.click()

    // Check the modal opened.
    await expect(networkPopover).toBeVisible()

    // Click off the modal.
    await page.mouse.click(100, 100)
    await expect(networkPopover).not.toBeVisible()

    // Turn off the network
    await scene.emulateNetworkConditions({
      offline: true,
      // values of 0 remove any active throttling. crbug.com/456324#c9
      latency: 0,
      downloadThroughput: -1,
      uploadThroughput: -1,
    })

    // Expect the network to be down
    await expect(networkToggle).toContainText('Network health (Offline)')
    await expect(scene.networkToggleConnected).toHaveCount(0)

    // Click the network toggle
    await networkToggle.click()

    // Check the modal opened.
    await expect(networkPopover).toBeVisible()

    // Click off the modal.
    await page.mouse.click(100, 100)
    await expect(networkPopover).not.toBeVisible()

    // Turn back on the network
    await scene.emulateNetworkConditions({
      offline: false,
      // values of 0 remove any active throttling. crbug.com/456324#c9
      latency: 0,
      downloadThroughput: -1,
      uploadThroughput: -1,
    })

    await expect(toolbar.startSketchBtn).not.toBeDisabled({
      timeout: 15000,
    })

    // (Second check) expect the network to be up
    await networkToggle.hover()
    await expect(
      networkToggleConnectedText.or(networkToggleWeakText)
    ).toBeVisible()
    await expect(scene.networkToggleConnected).toBeVisible()
  })

  test(
    'Paused stream freezes view frame, unpause reconnect is seamless to user',
    { tag: ['@skipLocalEngine', '@streamRenderer'] },
    async ({ page, homePage, scene, toolbar, editor }) => {
      const networkToggle = page.getByTestId(/network-toggle/)
      const networkToggleConnectedText = page.getByText(
        'Network health (Strong)'
      )
      const networkToggleWeakText = page.getByText('Network health (Ok)')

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
            page.evaluate(() => {
              const manager = window.app.singletons.kclManager
              return [...manager.artifactGraph.values()].filter(
                (a) => a.type === 'path'
              ).length
            })
          )
          .toBe(1)
        // Frame the profile itself before testing whether its stream frame freezes.
        await page.evaluate(async () => {
          const manager = window.app.singletons.kclManager
          const profiles = [...manager.artifactGraph.values()]
            .filter((a) => a.type === 'path')
            .map((a) => a.id)
          await window.engineCommandManager.sendSceneCommand({
            type: 'modeling_cmd_req',
            cmd_id: crypto.randomUUID(),
            cmd: {
              type: 'zoom_to_fit',
              object_ids: profiles,
              padding: 0.1,
              animated: false,
            },
          })
        })
        await scene.expectPixelColor(
          TEST_COLORS.GREY,
          { x: dim.width / 2 + dim.width / 100, y: dim.height / 2 },
          15
        )
      })

      await test.step('Verify pausing behavior', async () => {
        // Wait 5s + 1s to pause.
        await page.waitForTimeout(6000)

        // We should now be paused. To the user, it should appear we're still
        // connected.
        await networkToggle.hover()
        await expect(
          networkToggleConnectedText.or(networkToggleWeakText)
        ).toBeVisible()

        const center = {
          x: dim.width / 2,
          y: dim.height / 2,
        }

        let probe = { x: 0, y: 0 }

        // ... and the model's still visibly there
        probe.x = center.x + dim.width / 100
        probe.y = center.y
        await scene.expectPixelColor(TEST_COLORS.GREY, probe, 15)
        probe = { ...center }

        // Now move the mouse around to unpause!
        await circleMove(page, probe.x, probe.y, 20, 10)

        // ONCE AGAIN! Check the view area hasn't changed at all.
        // Check the pixel a couple times as it reconnects.
        // NOTE: Remember, idle behavior is still on at this point -
        // if this test takes longer than 5s shit WILL go south!
        probe.x = center.x + dim.width / 100
        probe.y = center.y
        await scene.expectPixelColor(TEST_COLORS.GREY, probe, 15)
        await page.waitForTimeout(1000)
        await scene.expectPixelColor(TEST_COLORS.GREY, probe, 15)
        probe = { ...center }

        // Ensure we're still connected
        await networkToggle.hover()
        await expect(
          networkToggleConnectedText.or(networkToggleWeakText)
        ).toBeVisible()
      })
    }
  )
})

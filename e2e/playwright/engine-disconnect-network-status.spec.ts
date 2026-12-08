import { isolateViteHmr } from '@e2e/playwright/lib/offline'
import { expect, test } from '@e2e/playwright/zoo-test'
import type { WebSocket } from '@playwright/test'

test(
  'reports browser reachability independently of an idle local scene',
  { tag: ['@web', '@browsers', '@localRenderer'] },
  async ({ editor, homePage, page, scene }) => {
    await isolateViteHmr(page.context())
    const sockets: WebSocket[] = []
    page.on('websocket', (socket) => {
      if (new URL(socket.url()).pathname === '/ws/modeling/commands') {
        sockets.push(socket)
      }
    })

    await homePage.goToModelingScene()
    await editor.openPane()
    await scene.waitForExecutionDoneAfter(() =>
      editor.replaceCode(
        '',
        `profile = startSketchOn(XY) |> circle(center = [0, 0], radius = 5)
body = extrude(profile, length = 10)`
      )
    )
    await expect
      .poll(
        () => sockets.length > 0 && sockets.every((socket) => socket.isClosed())
      )
      .toBe(true)
    for (const socket of sockets) {
      const { searchParams } = new URL(socket.url())
      expect(searchParams.get('geometry_only')).toBe('true')
      expect(searchParams.get('webrtc')).toBe('false')
    }

    const networkToggle = page.getByTestId(/^network-toggle-/)
    const popover = page.getByTestId('network-popover')
    const reachability = popover.locator('dt + dd').first()
    const engineSession = popover.locator('dt + dd').last()
    await expect(networkToggle).toContainText('Network health (Idle)')
    await networkToggle.click()
    await expect(reachability).toHaveText('Online')
    await expect(engineSession).toHaveText('Idle')
    await expect(popover.getByTestId('network')).toHaveText(['Idle', 'N/A'])
    const webSocket = popover
      .getByRole('listitem')
      .filter({ hasText: 'WebSocket' })
    await expect(webSocket).toContainText('Disconnected')
    await expect(popover.getByText('ICE', { exact: true })).toHaveCount(0)
    await expect(popover.getByText('WebRTC', { exact: true })).toHaveCount(0)

    const completedSessions = sockets.length
    const context = page.context()
    await context.setOffline(true)
    try {
      await expect(networkToggle).toContainText('Network health (Offline)')
      await expect(reachability).toHaveText('Offline')
      await expect(engineSession).toHaveText('Idle')
      await expect(popover.getByTestId('network')).toHaveText([
        'Offline',
        'N/A',
      ])
    } finally {
      await context.setOffline(false)
    }

    await expect(networkToggle).toContainText('Network health (Idle)')
    await expect(reachability).toHaveText('Online')
    await expect(engineSession).toHaveText('Idle')
    expect(sockets).toHaveLength(completedSessions)
  }
)

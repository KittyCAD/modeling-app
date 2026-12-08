import { isolateViteHmr } from '@e2e/playwright/lib/offline'
import { expect, test } from '@e2e/playwright/zoo-test'
import type { WebSocket } from '@playwright/test'
import assert from 'node:assert/strict'

const code = `@settings(kclVersion = "3.0-preview", defaultLengthUnit = mm)
profile = startSketchOn(XY)
  |> startProfile(at = [0, 0])
  |> line(end = [24, 0])
  |> line(end = [0, 16])
  |> line(end = [-24, 0])
  |> close()
body = extrude(profile, length = 12)
`

test(
  'runs the latest offline editor change once when back online',
  { tag: ['@web', '@browsers', '@localRenderer'] },
  async ({ editor, homePage, page, scene }) => {
    await isolateViteHmr(page.context())
    const sessions: { socket: WebSocket; payloads: string[] }[] = []
    page.on('websocket', (socket) => {
      if (new URL(socket.url()).pathname !== '/ws/modeling/commands') return
      const payloads: string[] = []
      sessions.push({ socket, payloads })
      socket.on('framesent', ({ payload }) => payloads.push(String(payload)))
    })
    await homePage.goToModelingScene()
    await editor.openPane()
    await scene.waitForExecutionDoneAfter(() => editor.replaceCode('', code))
    const waitForRelease = async () => {
      await expect
        .poll(
          async () => {
            return (
              sessions.length > 0 &&
              sessions.every(({ socket }) => socket.isClosed()) &&
              (await page.evaluate(() =>
                window.engineCommandManager.localSceneDisconnected.peek()
              ))
            )
          },
          { timeout: 20_000 }
        )
        .toBe(true)
    }
    await waitForRelease()
    const before = sessions.length
    const context = page.context()
    const canvas = page.locator('#stream canvas.pointer-events-none')
    const retainedViewport = await canvas.elementHandle()
    assert(retainedViewport, 'Expected a local renderer viewport')
    const preview = await canvas.screenshot()
    await context.setOffline(true)
    try {
      await page.waitForFunction(() => !navigator.onLine)
      await editor.replaceCodeByTyping('length = 12', 'length = 18')
      await expect(page.getByTestId('engine-executing-status')).toContainText(
        /Model is out of date/
      )
      await editor.replaceCodeByTyping('length = 18', 'length = 27')
      expect(sessions).toHaveLength(before)
      expect(await canvas.screenshot()).toEqual(preview)
    } finally {
      await context.setOffline(false)
    }
    await expect.poll(() => sessions.length).toBe(before + 1)
    await waitForRelease()
    expect(sessions.at(-1)?.payloads.join('')).toMatch(/"distance":27(?:[.,}])/)
    expect(await retainedViewport.evaluate((node) => node.isConnected)).toBe(
      true
    )
    await expect
      .poll(async () => (await canvas.screenshot()).equals(preview))
      .toBe(false)
  }
)

test(
  'catches up an offline editor change made after an active connection is lost',
  { tag: ['@web', '@browsers', '@localRenderer'] },
  async ({ editor, homePage, page, scene }) => {
    const context = page.context()
    await isolateViteHmr(context)
    await homePage.goToModelingScene()
    await editor.openPane()
    await scene.waitForExecutionDoneAfter(() => editor.replaceCode('', code))
    await expect
      .poll(() =>
        page.evaluate(() =>
          window.engineCommandManager.localSceneDisconnected.peek()
        )
      )
      .toBe(true)

    const sessions: { socket: WebSocket; payloads: string[] }[] = []
    page.on('websocket', (socket) => {
      if (new URL(socket.url()).pathname !== '/ws/modeling/commands') return
      const payloads: string[] = []
      sessions.push({ socket, payloads })
      socket.on('framesent', ({ payload }) => payloads.push(String(payload)))
    })
    const opening = page.waitForEvent(
      'websocket',
      (socket) => new URL(socket.url()).pathname === '/ws/modeling/commands'
    )
    await editor.replaceCodeByTyping('length = 12', 'length = 18')
    const active = await opening
    expect(active.isClosed()).toBe(false)
    let beforeOnline = sessions.length
    await context.setOffline(true)
    try {
      await page.waitForFunction(() => !navigator.onLine)
      await editor.replaceCodeByTyping('length = 18', 'length = 27')
      await expect(page.getByTestId('engine-executing-status')).toContainText(
        /Model is out of date/
      )
      beforeOnline = sessions.length
    } finally {
      await context.setOffline(false)
    }

    await expect
      .poll(
        () =>
          sessions
            .slice(beforeOnline)
            .some(
              ({ socket, payloads }) =>
                socket.isClosed() &&
                /"distance":27(?:[.,}])/.test(payloads.join(''))
            ),
        { timeout: 15_000 }
      )
      .toBe(true)
    await expect(page.getByTestId('engine-executing-status')).not.toContainText(
      /Model is out of date/
    )
  }
)

import { expect, test } from '@e2e/playwright/base-test'
import {
  mockClientErrorReports,
  setup,
  waitForAppLoad,
} from '@e2e/playwright/lib/appSetup'
import { navigateToAppRoute } from '@e2e/playwright/lib/appTestUtils'
import { mockCloudStorage } from '@e2e/playwright/lib/cloudStorageFixture'
import { isolateViteHmr } from '@e2e/playwright/lib/offline'
import type { WebSocket } from '@playwright/test'
import assert from 'node:assert/strict'
import { PROJECT_SHELL_FEATURE } from '@src/lib/projectSession/next/feature'

const code = `@settings(kclVersion = 3.0, defaultLengthUnit = mm)
profile = startSketchOn(XY)
  |> startProfile(at = [0, 0])
  |> line(end = [24, 0])
  |> line(end = [0, 16])
  |> line(end = [-24, 0])
  |> close()
body = extrude(profile, length = 12)
`

test(
  'runs the latest offline Code edit in the existing project-shell viewport',
  { tag: ['@web', '@browsers', '@localRenderer'] },
  async ({ context, page }, testInfo) => {
    await isolateViteHmr(context)
    await mockClientErrorReports(context)
    await mockCloudStorage(context, { mockModeling: false })
    await setup(context, page, testInfo, [PROJECT_SHELL_FEATURE], {
      reload: false,
    })
    await navigateToAppRoute(page, '/home')
    await waitForAppLoad(page)
    const root = '/documents/offline-edit'
    await page.evaluate(
      async ({ root, code }) => {
        await window.fsZds.mkdir(root, { recursive: true })
        await window.fsZds.writeFile(
          `${root}/main.kcl`,
          new TextEncoder().encode(code)
        )
      },
      { root, code }
    )

    const sessions: { socket: WebSocket; payloads: string[] }[] = []
    page.on('websocket', (socket) => {
      if (new URL(socket.url()).pathname !== '/ws/modeling/commands') return
      const payloads: string[] = []
      sessions.push({ socket, payloads })
      socket.on('framesent', ({ payload }) => payloads.push(String(payload)))
    })

    await navigateToAppRoute(page, `/local/${encodeURIComponent(root)}`)
    const viewport = page
      .getByRole('tabpanel', { name: 'main.kcl', includeHidden: true })
      .first()
    await expect(
      viewport.getByRole('toolbar', { name: 'Modeling tools' })
    ).toBeVisible({ timeout: 20_000 })
    const waitForRelease = (count: number) =>
      expect
        .poll(() => sessions.map(({ socket }) => socket.isClosed()), {
          timeout: 20_000,
        })
        .toEqual(Array<boolean>(count).fill(true))
    await waitForRelease(1)
    const canvas = viewport.locator('canvas.pointer-events-none')
    const retainedViewport = await canvas.elementHandle()
    assert(retainedViewport, 'Expected a local renderer viewport')
    const preview = await canvas.screenshot()

    // Keep the Modeling view mounted while editing the same local document in
    // a separate Code tab. Its default Modeling mode opens one setup session.
    await page.getByRole('button', { name: 'Open editor' }).click()
    await page.getByRole('option', { name: 'main.kcl' }).click()
    await expect(page.getByRole('tab', { name: 'main.kcl' })).toHaveCount(2)
    await waitForRelease(2)
    await page.getByRole('button', { name: 'Mode for main.kcl' }).last().click()
    await page.getByRole('button', { name: 'Code', exact: true }).click()
    const before = sessions.length

    await context.setOffline(true)
    try {
      await page.waitForFunction(() => !navigator.onLine)
      const editor = page.locator('.cm-content')
      await editor.click()
      const replace = async (length: number) => {
        await page.keyboard.press('ControlOrMeta+a')
        await page.keyboard.insertText(
          code.replace('length = 12', `length = ${length}`)
        )
      }
      await replace(18)
      await expect(
        page.locator('[role="status"][aria-label^="Model is out of date"]')
      ).toHaveCount(1)
      await replace(27)
      expect(sessions).toHaveLength(before)
    } finally {
      await context.setOffline(false)
    }
    await page.getByRole('tab', { name: 'main.kcl' }).first().click()
    await expect
      .poll(
        () => {
          const resumed = sessions.slice(before)
          if (resumed.some(({ socket }) => !socket.isClosed())) return
          return resumed.flatMap(({ payloads }) =>
            Array.from(
              payloads
                .join('')
                .matchAll(/"type":"extrude"[^}]*"distance":(\d+)/g),
              (match) => Number(match[1])
            )
          )
        },
        { timeout: 20_000 }
      )
      .toEqual([27])
    expect(await retainedViewport.evaluate((node) => node.isConnected)).toBe(
      true
    )
    await expect(
      viewport.getByRole('status', { name: 'Engine execution finished' })
    ).toBeVisible()
    await expect
      .poll(async () => (await canvas.screenshot()).equals(preview))
      .toBe(false)
  }
)

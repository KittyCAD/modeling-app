import { expect, test } from '@e2e/playwright/base-test'
import { mockClientErrorReports, setup } from '@e2e/playwright/lib/appSetup'
import { navigateToAppRoute } from '@e2e/playwright/lib/appTestUtils'
import { mockCloudStorage } from '@e2e/playwright/lib/cloudStorageFixture'
import { isolateViteHmr } from '@e2e/playwright/lib/offline'
import type { WebSocket } from '@playwright/test'
import { PROJECT_SHELL_FEATURE } from '@src/lib/projectSession/next/feature'

// Each planar cap needs native reparameterization to get its exact sketch frame.
const model = `@settings(kclVersion = 3.0, defaultLengthUnit = mm)
body = startSketchOn(XZ)
  |> startProfile(at = [0, 0])
  |> yLine(length = 20)
  |> xLine(length = 10)
  |> yLine(length = -20)
  |> close()
  |> revolve(axis = Y)
`

test(
  'keeps the project-shell viewport across Engine sessions',
  { tag: ['@web', '@browsers', '@localRenderer'] },
  async ({ context, page }, testInfo) => {
    await isolateViteHmr(context)
    await mockClientErrorReports(context)
    const { project } = await mockCloudStorage(context, { mockModeling: false })
    project.files['main.kcl'] = model
    await setup(context, page, testInfo, [PROJECT_SHELL_FEATURE], {
      reload: false,
    })
    const sessions: { socket: WebSocket; revolved: boolean }[] = []
    page.on('websocket', (socket) => {
      if (new URL(socket.url()).pathname !== '/ws/modeling/commands') {
        return
      }
      const session = { socket, revolved: false }
      sessions.push(session)
      socket.on('framesent', ({ payload }) => {
        if (payload.toString().includes('"type":"revolve"')) {
          session.revolved = true
        }
      })
    })
    await navigateToAppRoute(page, `/project/${project.id}`)
    await expect(page).toHaveURL(new RegExp(`/project/${project.id}`))
    const tab = page.getByRole('tabpanel', { name: 'main.kcl' })
    await expect(
      tab.getByRole('toolbar', { name: 'Modeling tools' })
    ).toBeVisible({ timeout: 20_000 })
    const waitForClosedSessions = (count: number) =>
      expect
        .poll(() => sessions.map(({ socket }) => socket.isClosed()), {
          timeout: 30_000,
        })
        .toEqual(Array<boolean>(count).fill(true))
    await waitForClosedSessions(1)

    const canvas = tab.locator('canvas.pointer-events-none')
    await expect(canvas).toBeVisible()
    const originalCanvas = await canvas.elementHandle()
    if (!originalCanvas) throw new Error('Expected the project-shell canvas')
    const beforeZoom = await canvas.screenshot()
    await context.setOffline(true)
    try {
      await page.waitForFunction(() => !navigator.onLine)
      await canvas.hover({ force: true })
      await page.mouse.wheel(0, -300)
      await expect
        .poll(async () => (await canvas.screenshot()).equals(beforeZoom))
        .toBe(false)
      expect(await originalCanvas.evaluate((node) => node.isConnected)).toBe(
        true
      )
    } finally {
      await context.setOffline(false)
    }
    await page.waitForFunction(() => navigator.onLine)
    expect(sessions).toHaveLength(1)

    await tab.getByRole('button', { name: 'Physical analysis' }).focus()
    await page.keyboard.press('ControlOrMeta+k')
    await page.getByPlaceholder('Search commands').fill('Render code')
    await page.getByText('Render code', { exact: true }).click()
    await waitForClosedSessions(2)
    expect(sessions.map(({ revolved }) => revolved)).toEqual([true, true])
    expect(await originalCanvas.evaluate((node) => node.isConnected)).toBe(true)
    await expect(
      tab.getByRole('status', { name: 'Engine execution finished' })
    ).toBeVisible()
  }
)

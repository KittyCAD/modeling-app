import { test as browserTest } from '@e2e/playwright/base-test'
import { mockClientErrorReports, setup } from '@e2e/playwright/lib/appSetup'
import { navigateToAppRoute } from '@e2e/playwright/lib/appTestUtils'
import { mockCloudStorage } from '@e2e/playwright/lib/cloudStorageFixture'
import { PROJECT_SHELL_FEATURE } from '@src/lib/projectSession/next/feature'
import type { WebSocket } from '@playwright/test'
import { isolateViteHmr } from '@e2e/playwright/lib/offline'
import { expect, test } from '@e2e/playwright/zoo-test'

const code = `@settings(kclVersion = 3.0, defaultLengthUnit = mm)
profile = startSketchOn(XY)
  |> startProfile(at = [0, 0])
  |> line(end = [24, 0])
  |> line(end = [0, 16])
  |> line(end = [-24, 0])
  |> close()
body = extrude(profile, length = 12)
`

for (const outcome of ['cancel', 'save'] as const) {
  test(
    outcome === 'cancel'
      ? 'canceling the destination picker never opens an export session'
      : 'exports the submitted revision even if KCL changes before the destination is confirmed',
    { tag: ['@web', '@localRenderer'] },
    async ({ cmdBar, editor, homePage, page, scene }) => {
      await isolateViteHmr(page.context())
      const sessions: {
        socket: WebSocket
        requests: string[]
      }[] = []
      page.on('websocket', (socket) => {
        if (new URL(socket.url()).pathname !== '/ws/modeling/commands') return
        const requests: string[] = []
        sessions.push({ socket, requests })
        socket.on('framesent', ({ payload }) => requests.push(String(payload)))
      })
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
      const before = sessions.length

      await page.evaluate(() => {
        const testWindow = window as typeof window & {
          playwrightSkipFilePicker: boolean
          exportPicker?: {
            name?: string
            bytes: number
            confirm?: (save: boolean) => void
          }
        }
        const picker: NonNullable<typeof testWindow.exportPicker> = {
          bytes: 0,
        }
        testWindow.exportPicker = picker
        testWindow.playwrightSkipFilePicker = false
        Object.defineProperty(window, 'showSaveFilePicker', {
          configurable: true,
          value: ({ suggestedName }: { suggestedName: string }) =>
            new Promise((resolve, reject) => {
              picker.name = suggestedName
              picker.confirm = (save) => {
                if (!save) {
                  reject(new DOMException('Picker canceled', 'AbortError'))
                  return
                }
                resolve({
                  createWritable: async () => ({
                    write: async (blob: Blob) => {
                      picker.bytes = blob.size
                    },
                    close: async () => {},
                  }),
                })
              }
            }),
        })
      })

      await page.getByTestId('export-pane-button').click()
      await page.getByRole('option', { name: 'STEP', exact: true }).click()
      await cmdBar.submit()
      const status = page.getByRole('status').filter({
        hasText: 'Choose export destination',
      })
      await expect(status).toBeVisible()
      expect(sessions).toHaveLength(before)

      if (outcome === 'save') {
        // Leave local editing enabled without opening a second modeling session
        // on a dev Engine configured to accept only one peer.
        await page.evaluate(() =>
          window.app.singletons.kclManager.setEditorAutomaticallyRender(false)
        )
        await editor.replaceCodeByTyping('length = 12', 'length = 27')
        await editor.expectEditor.toContain('length = 27')
      }

      await page.evaluate((save) => {
        const testWindow = window as typeof window & {
          exportPicker: { confirm: (save: boolean) => void }
        }
        testWindow.exportPicker.confirm(save)
      }, outcome === 'save')

      if (outcome === 'cancel') {
        await expect(status).toBeHidden()
        expect(sessions).toHaveLength(before)
        return
      }

      await expect(
        page.getByText('Exported successfully.', { exact: true })
      ).toBeVisible()
      const [exportSession] = sessions.slice(before)
      expect(sessions).toHaveLength(before + 1)
      expect(exportSession.requests.join('')).toContain('"distance":12')
      expect(exportSession.requests.join('')).not.toContain('"distance":27')
      expect(exportSession.requests.join('')).not.toContain('"type":"gltf"')
      await expect.poll(() => exportSession.socket.isClosed()).toBe(true)
      const output = await page.evaluate(() => {
        const testWindow = window as typeof window & {
          exportPicker: { name: string; bytes: number }
        }
        return {
          name: testWindow.exportPicker.name,
          bytes: testWindow.exportPicker.bytes,
        }
      })
      expect(output.name).toMatch(/\.step$/)
      expect(output.bytes).toBeGreaterThan(0)
    }
  )
}

browserTest(
  'exports a project-shell model through a temporary session and leaves its viewport mounted',
  { tag: ['@web', '@localRenderer'] },
  async ({ context, page }, testInfo) => {
    await isolateViteHmr(context)
    await mockClientErrorReports(context)
    const { project } = await mockCloudStorage(context, { mockModeling: false })
    project.files['main.kcl'] = code
    await setup(context, page, testInfo, [PROJECT_SHELL_FEATURE], {
      reload: false,
    })

    const sockets: WebSocket[] = []
    page.on('websocket', (socket) => {
      if (new URL(socket.url()).pathname === '/ws/modeling/commands') {
        sockets.push(socket)
      }
    })
    await navigateToAppRoute(page, `/project/${project.id}`)
    const view = page.getByRole('tabpanel', { name: 'main.kcl' })
    await expect(
      view.getByRole('toolbar', { name: 'Modeling tools' })
    ).toBeVisible()
    const canvas = await view
      .locator('canvas.pointer-events-none')
      .elementHandle()
    if (!canvas) throw new Error('Expected the project-shell viewport')
    await expect
      .poll(() => sockets.map((socket) => socket.isClosed()))
      .toEqual([true])

    await page.evaluate(() => {
      ;(
        window as typeof window & { playwrightSkipFilePicker: boolean }
      ).playwrightSkipFilePicker = true
    })
    await view
      .getByRole('button', { name: 'Start Sketch', exact: true })
      .focus()
    await page.keyboard.press('ControlOrMeta+k')
    await page.getByPlaceholder('Search commands').fill('Export 3D model')
    await page.getByText('Export 3D model', { exact: true }).click()
    await page.getByRole('option', { name: 'STEP', exact: true }).click()
    const download = page.waitForEvent('download')
    await page.getByTestId('command-bar-submit').click()
    expect((await download).suggestedFilename()).toMatch(/\.step$/)
    await expect
      .poll(() => sockets.map((socket) => socket.isClosed()))
      .toEqual([true, true])
    expect(await canvas.evaluate((node) => node.isConnected)).toBe(true)
  }
)

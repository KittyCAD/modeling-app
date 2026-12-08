import { expect, test } from '@e2e/playwright/zoo-test'
import { test as browserTest } from '@e2e/playwright/base-test'
import { ModelingDialogFixture } from '@e2e/playwright/fixtures/modelingDialogFixture'
import {
  mockClientErrorReports,
  setup,
  waitForAppLoad,
} from '@e2e/playwright/lib/appSetup'
import { navigateToAppRoute } from '@e2e/playwright/lib/appTestUtils'
import { mockCloudStorage } from '@e2e/playwright/lib/cloudStorageFixture'
import { isolateViteHmr } from '@e2e/playwright/lib/offline'
import type { WebSocket } from '@playwright/test'
import { PROJECT_SHELL_FEATURE } from '@src/lib/projectSession/next/feature'

const model = `@settings(kclVersion = 3.0)
profile = sketch(on = XY) {
  line(start = [0mm, 0mm], end = [20mm, 0mm])
  line(start = [20mm, 0mm], end = [20mm, 20mm])
  line(start = [20mm, 20mm], end = [0mm, 20mm])
  line(start = [0mm, 20mm], end = [0mm, 0mm])
}
section = region(point = [10mm, 10mm], sketch = profile)
body = extrude(section, length = 10mm)
`

test(
  'adds a Fillet to KCL offline and renders it after reconnecting',
  { tag: ['@web', '@browsers', '@localRenderer'] },
  async ({ editor, homePage, modelingDialog, page, scene, toolbar }) => {
    await isolateViteHmr(page.context())
    const sockets: WebSocket[] = []
    page.on('websocket', (socket) => {
      if (new URL(socket.url()).pathname === '/ws/modeling/commands') {
        sockets.push(socket)
      }
    })
    const expectIdle = () =>
      expect
        .poll(
          async () =>
            sockets.length > 0 &&
            sockets.every((socket) => socket.isClosed()) &&
            page.evaluate(() =>
              window.engineCommandManager.localSceneDisconnected.peek()
            ),
          { timeout: 30_000 }
        )
        .toBe(true)

    await homePage.goToModelingScene()
    await editor.openPane()
    await scene.waitForExecutionDoneAfter(() => editor.replaceCode('', model))
    await expectIdle()
    const completedSessions = sockets.length
    const [edge] = await scene.getProjectedEntities({
      kind: 'edge',
      visible: true,
      limit: 1,
    })
    if (!edge) throw new Error('No rendered solid edge was available')
    const [clickEdge] = await scene.findEntity('edge', edge.id)
    await clickEdge()
    await toolbar.expectSelection('1 edge')
    await toolbar.filletButton.click()
    await expect(modelingDialog.selection('Selection')).toHaveText('1 edge')
    await modelingDialog.fillInput('radius', '0.75mm')
    const readFaceCount = async () =>
      (await scene.getProjectedEntities({ kind: 'bodyFace' })).length
    const originalFaceCount = await readFaceCount()
    const browserContext = page.context()
    await browserContext.setOffline(true)
    try {
      await page.waitForFunction(() => !navigator.onLine)
      await modelingDialog.submit()
      await editor.expectEditor.toContain('fillet(')
      await expect(
        page.getByText(
          'KCL updated. Preview will render when Engine reconnects.'
        )
      ).toBeVisible()
      expect(sockets).toHaveLength(completedSessions)
      expect(await readFaceCount()).toBe(originalFaceCount)
    } finally {
      await browserContext.setOffline(false)
    }

    await expect
      .poll(readFaceCount, { timeout: 30_000 })
      .toBeGreaterThan(originalFaceCount)
    await expectIdle()
    expect(sockets).toHaveLength(completedSessions + 1)

    await scene.waitForExecutionDoneAfter(() =>
      page.locator('.cm-editor .cm-content').first().press('ControlOrMeta+z')
    )
    await expect.poll(readFaceCount).toBe(originalFaceCount)
    await expectIdle()
  }
)

browserTest(
  'renders the project-shell Fillet after leaving offline mode',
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
    const root = '/documents/offline-fillet'
    await page.evaluate(
      async ({ root, model }) => {
        await window.fsZds.mkdir(root, { recursive: true })
        await window.fsZds.writeFile(
          `${root}/main.kcl`,
          new TextEncoder().encode(model)
        )
      },
      { root, model }
    )
    const sockets: WebSocket[] = []
    const filletSessions: WebSocket[] = []
    page.on('websocket', (socket) => {
      if (new URL(socket.url()).pathname === '/ws/modeling/commands') {
        sockets.push(socket)
        socket.on('framesent', ({ payload }) => {
          if (
            /"type":"solid3d_cut_edge(?:_references|s)"/.test(String(payload))
          ) {
            filletSessions.push(socket)
          }
        })
      }
    })
    const expectIdle = (count: number) =>
      expect
        .poll(() => sockets.map((socket) => socket.isClosed()), {
          timeout: 30_000,
        })
        .toEqual(Array<boolean>(count).fill(true))

    await navigateToAppRoute(page, `/local/${encodeURIComponent(root)}`)
    const tab = page.getByRole('tabpanel', { name: 'main.kcl' })
    const toolbar = tab.getByRole('toolbar', { name: 'Modeling tools' })
    await expect(toolbar).toBeVisible({ timeout: 20_000 })
    const canvas = tab.locator('canvas.pointer-events-none')
    await expect(canvas).toBeVisible()
    await expectIdle(1)
    const originalPreview = await canvas.screenshot()
    const bounds = await canvas.boundingBox()
    if (!bounds) throw new Error('No model canvas was available')
    await page.mouse.click(
      bounds.x + bounds.width * 0.5,
      bounds.y + bounds.height * 0.75
    )
    await expect(tab.getByTestId('selection-status')).toContainText('1 edge')
    await toolbar.getByTestId('fillet3d').click()
    const dialog = new ModelingDialogFixture(page)
    await expect(dialog.selection('Selection')).toHaveText('1 edge')
    await dialog.fillInput('radius', '0.75mm')
    await context.setOffline(true)
    try {
      await page.waitForFunction(() => !navigator.onLine)
      await dialog.submit()
      await expect(
        page.getByText(
          'KCL updated. Preview will render when Engine reconnects.'
        )
      ).toBeVisible()
      expect(sockets).toHaveLength(1)
      await expect
        .poll(async () =>
          page.evaluate(
            async (root) =>
              new TextDecoder().decode(
                await window.fsZds.readFile(`${root}/main.kcl`)
              ),
            root
          )
        )
        .toContain('fillet(')
    } finally {
      await context.setOffline(false)
    }
    await expectIdle(2)
    expect(filletSessions).toEqual([sockets[1]])
    await expect(
      tab.getByRole('status', { name: 'Engine execution finished' })
    ).toBeVisible()
    await expect
      .poll(async () => (await canvas.screenshot()).equals(originalPreview))
      .toBe(false)
  }
)

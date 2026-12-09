import { expect, test } from '@e2e/playwright/zoo-test'
import { isolateViteHmr } from '@e2e/playwright/lib/offline'
import type { Page, WebSocket } from '@playwright/test'

const projectName = 'persistent-revision-cache'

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

test.beforeEach(async ({ folderSetupFn, fs, page }) => {
  await isolateViteHmr(page.context())
  await folderSetupFn(async (directory) => {
    const project = await fs.join(directory, projectName)
    await fs.mkdir(project, { recursive: true })
    await fs.writeFile(
      await fs.join(project, 'main.kcl'),
      new TextEncoder().encode(model)
    )
  })
})

function watchEngine(page: Page) {
  const sockets: WebSocket[] = []
  page.on('websocket', (socket) => {
    if (new URL(socket.url()).pathname === '/ws/modeling/commands')
      sockets.push(socket)
  })
  return sockets
}

async function waitForIdle(page: Page) {
  await expect
    .poll(
      () =>
        page.evaluate(() =>
          window.engineCommandManager.localSceneDisconnected.peek()
        ),
      { timeout: 30_000 }
    )
    .toBe(true)
}

test(
  'restores a previous revision when undoing a Fillet without waking Engine',
  { tag: ['@web', '@browsers', '@localRenderer'] },
  async ({ editor, homePage, modelingDialog, page, scene, toolbar }) => {
    const sockets = watchEngine(page)
    const faceCount = async () =>
      (await scene.getProjectedEntities({ kind: 'bodyFace' }).catch(() => []))
        .length

    await homePage.openProject(projectName)
    await waitForIdle(page)
    await expect.poll(faceCount).toBe(6)
    expect(sockets).toHaveLength(1)
    expect(sockets.every((socket) => socket.isClosed())).toBe(true)

    await editor.openPane()
    const [edge] = await scene.getProjectedEntities({
      kind: 'edge',
      visible: true,
      limit: 1,
    })
    if (!edge) throw new Error('The original solid had no selectable edge')
    const [clickEdge] = await scene.findEntity('edge', edge.id)
    await clickEdge()
    await toolbar.expectSelection('1 edge')
    await toolbar.filletButton.click()
    await expect(modelingDialog.selection('Selection')).toHaveText('1 edge')
    await modelingDialog.fillInput('radius', '0.75mm')
    await modelingDialog.submit()

    await editor.expectEditor.toContain('fillet(')
    await expect.poll(faceCount, { timeout: 30_000 }).toBeGreaterThan(6)
    await waitForIdle(page)
    const sessionsAfterFillet = sockets.length
    expect(sessionsAfterFillet).toBeGreaterThan(1)

    await page
      .locator('.cm-editor .cm-content')
      .first()
      .press('ControlOrMeta+z')
    await expect
      .poll(() =>
        page.evaluate(() => window.app.project?.executingEditor.value?.code)
      )
      .toBe(model)
    await expect.poll(faceCount, { timeout: 30_000 }).toBe(6)
    await waitForIdle(page)
    expect(sockets).toHaveLength(sessionsAfterFillet)
  }
)

test(
  'reopens a project after reloading Studio without waking Engine',
  { tag: ['@web', '@browsers', '@localRenderer'] },
  async ({ folderSetupFn, homePage, page, scene }) => {
    const sockets = watchEngine(page)
    const faceCount = async () =>
      (await scene.getProjectedEntities({ kind: 'bodyFace' }).catch(() => []))
        .length

    await homePage.openProject(projectName)
    await waitForIdle(page)
    await expect.poll(faceCount).toBe(6)
    expect(sockets).toHaveLength(1)

    // Reloading disposes the renderer, editor history and in-memory cache.
    await homePage.goToHomePageFromModeling()
    await folderSetupFn(async () => {})
    await homePage.openProject(projectName)
    await expect.poll(faceCount, { timeout: 30_000 }).toBe(6)
    await waitForIdle(page)
    expect(sockets).toHaveLength(1)
  }
)

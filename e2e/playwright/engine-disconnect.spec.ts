import { getPixelRGBs } from '@e2e/playwright/lib/imageAssertions'
import { isolateViteHmr } from '@e2e/playwright/lib/offline'
import { expect, test } from '@e2e/playwright/zoo-test'
import type { Page, WebSocket } from '@playwright/test'
import { DefaultLayoutPaneID } from '@src/lib/layout'

const code = `@settings(kclVersion = "3.0-preview", defaultLengthUnit = mm)
profile = startSketchOn(XY)
  |> startProfile(at = [0, 0])
  |> line(end = [24, 0])
  |> line(end = [0, 16])
  |> line(end = [-24, 0])
  |> close()
body = extrude(profile, length = 12)
hide(body)
showBlock = view::named(
  "Show Block",
  camera = view::oriented(view::Orientation::Isometric, distance = 95mm),
  baseline = view::Visibility::Show,
)
`

function expectLocalSelection(page: Page, entityIds: string[]) {
  return expect
    .poll(() =>
      page.evaluate(async () => {
        const response = await window.engineCommandManager.sendSceneCommand({
          type: 'modeling_cmd_req',
          cmd_id: crypto.randomUUID(),
          cmd: { type: 'select_get' },
        })
        if (!response || Array.isArray(response) || !response.success) {
          return
        }
        if (!('resp' in response) || response.resp?.type !== 'modeling') {
          return
        }
        const result = response.resp.data.modeling_response
        if (result.type === 'select_get') {
          return result.data.entity_ids
        }
      })
    )
    .toEqual(entityIds)
}

test(
  'selects and measures with no Engine session, then reconnects to model',
  { tag: ['@web', '@browsers', '@localRenderer'] },
  async ({ editor, homePage, modelingDialog, page, scene, toolbar }) => {
    await isolateViteHmr(page.context())
    const sockets: WebSocket[] = []
    page.on('websocket', (socket) => {
      if (new URL(socket.url()).pathname === '/ws/modeling/commands') {
        sockets.push(socket)
      }
    })
    const waitForDisconnect = async () => {
      await expect
        .poll(
          async () =>
            sockets.length > 0 &&
            sockets.every((socket) => socket.isClosed()) &&
            (await page.evaluate(() =>
              window.engineCommandManager.localSceneDisconnected.peek()
            )),
          {
            timeout: 30_000,
          }
        )
        .toBe(true)
    }

    await homePage.goToModelingScene()
    await editor.openPane()
    await scene.waitForExecutionDoneAfter(() => editor.replaceCode('', code))
    await waitForDisconnect()

    await test.step('Re-execute a direct KCL edit and release its Engine session', async () => {
      const beforeEdit = sockets.length
      await scene.waitForExecutionDoneAfter(() =>
        editor.replaceCodeByTyping('length = 12', 'length = 18')
      )
      await waitForDisconnect()
      expect(sockets).toHaveLength(beforeEdit + 1)
    })

    const completedSessions = sockets.length

    const browserContext = page.context()
    await browserContext.setOffline(true)
    try {
      await page.waitForFunction(() => !navigator.onLine)
      await test.step('Show a hidden body and analyze it while disconnected', async () => {
        await expect
          .poll(() =>
            scene.getProjectedEntities({
              kind: 'bodyFace',
              visible: true,
              limit: 1,
            })
          )
          .toEqual([])
        await toolbar.openPane(DefaultLayoutPaneID.NamedViews)
        const views = page.getByTestId('named-view-row')
        const showBlock = views.filter({ hasText: 'Show Block' })
        await showBlock
          .getByRole('button', { name: 'Apply Show Block', exact: true })
          .click()
        await expect(showBlock).toHaveAttribute('data-active', 'true')
        await expect
          .poll(
            async () =>
              (
                await scene.getProjectedEntities({
                  kind: 'bodyFace',
                  visible: true,
                  limit: 1,
                })
              ).length
          )
          .toBeGreaterThan(0)

        await page.getByTestId('physical-analysis-status').click()
        const analysis = page.getByTestId('physical-analysis-draggable-panel')
        await analysis
          .getByTestId('physical-analysis-volume-unit')
          .selectOption('cm3')
        await expect(
          analysis.getByTitle('Copy physical analysis', { exact: true })
        ).toContainText(/6[.,]912\s*cm³/)
        await analysis.getByRole('button', { name: 'Close' }).click()
        await toolbar.closePane(DefaultLayoutPaneID.NamedViews)
        expect(sockets).toHaveLength(completedSessions)
      })

      await test.step('Use the rendered model with the modeling socket closed', async () => {
        await expect(toolbar.startSketchBtn).toBeEnabled()
        const [face] = await scene.getProjectedEntities({
          kind: 'bodyFace',
          visible: true,
          limit: 1,
        })
        const [edge] = await scene.getProjectedEntities({
          kind: 'edge',
          visible: true,
          limit: 1,
        })
        if (!face || !edge) {
          throw new Error('Could not find a visible face and edge')
        }
        const [clickFace] = await scene.findEntity('bodyFace', face.id)
        await clickFace()
        await page.mouse.move(0, 0)
        await toolbar.expectSelection('1 face')
        await expectLocalSelection(page, [face.id])

        const [clickEdge] = await scene.findEntity('edge', edge.id, {
          timeout: 10_000,
        })
        await clickEdge()
        await page.mouse.move(0, 0)
        await toolbar.expectSelection('1 edge')
        await expectLocalSelection(page, [edge.id])
        await expect(page.getByTestId('measurement-status')).toContainText(
          /≈ (16|18|24) mm/
        )

        expect(sockets).toHaveLength(completedSessions)
      })
    } finally {
      await browserContext.setOffline(false)
    }
    await page.waitForFunction(() => navigator.onLine)
    expect(sockets).toHaveLength(completedSessions)

    await test.step('Draft an edit with the Engine socket still closed', async () => {
      await toolbar.filletButton.click()
      await expect(modelingDialog.selection('Selection')).toHaveText('1 edge')
      await modelingDialog.fillInput('radius', '0.75mm')
      expect(sockets).toHaveLength(completedSessions)
    })

    await test.step('Execute the committed edit and release its Engine session', async () => {
      await scene.waitForExecutionDoneAfter(() => modelingDialog.submit())
      await editor.expectEditor.toContain('fillet(')
      await expect(page.locator('.cm-lint-marker-error')).toHaveCount(0)
      expect(sockets).toHaveLength(completedSessions + 1)
      await waitForDisconnect()
      await expect(toolbar.startSketchBtn).toBeEnabled()
    })
  }
)

test(
  'removing an extrusion refreshes the stationary viewport',
  { tag: ['@web', '@browsers', '@localRenderer'] },
  async ({ editor, homePage, modelingDialog, page, scene, toolbar }) => {
    await page.evaluate(() => {
      window.app.settings.actor.send({
        type: 'set.modeling.enableSSAO',
        data: { level: 'user', value: true },
      })
    })
    await page.waitForFunction(
      () =>
        window.app.settings.actor.getSnapshot().context.modeling.enableSSAO
          .current
    )
    const sketch = `@settings(kclVersion = 3.0, experimentalFeatures = allow)
profile = sketch(on = XY) {
  a = line(start = [var -10mm, var -8mm], end = [var 10mm, var -8mm])
  b = line(start = [var 10mm, var -8mm], end = [var 10mm, var 8mm])
  c = line(start = [var 10mm, var 8mm], end = [var -10mm, var 8mm])
  d = line(start = [var -10mm, var 8mm], end = [var -10mm, var -8mm])
  coincident([a.end, b.start])
  coincident([b.end, c.start])
  coincident([c.end, d.start])
  coincident([d.end, a.start])
  horizontal(a)
  vertical(b)
  horizontal(c)
  vertical(d)
}
`
    const sockets: WebSocket[] = []
    page.on('websocket', (socket) => {
      if (new URL(socket.url()).pathname === '/ws/modeling/commands') {
        sockets.push(socket)
      }
    })
    const waitForDisconnect = () =>
      expect
        .poll(
          () =>
            sockets.length > 0 && sockets.every((socket) => socket.isClosed()),
          {
            timeout: 15_000,
          }
        )
        .toBe(true)

    await homePage.goToModelingScene()
    await editor.openPane()
    await scene.waitForExecutionDoneAfter(() => editor.replaceCode('', sketch))
    await editor.closePane()
    await scene.moveCameraTo({ x: 24, y: -2, z: 110 }, { x: 24, y: 0, z: 0 })
    await waitForDisconnect()

    await toolbar.extrudeButton.click()
    const [region] = await scene.getProjectedEntities({
      kind: 'sketchFace',
      visible: true,
      limit: 1,
    })
    if (!region) {
      throw new Error('Could not locate the sketch region')
    }
    const getPixels = getPixelRGBs(page)
    const beforeSelection = await getPixels(region, 3)
    const [pickRegion] = await scene.findEntity('sketchFace', region.id)
    await pickRegion()
    await page.mouse.move(0, 0)
    await expect(modelingDialog.selection('Profiles')).toHaveText('1 region')
    await expectLocalSelection(page, [region.id])
    await expect
      .poll(async () =>
        (await getPixels(region, 3)).some((pixel, point) =>
          pixel.some(
            (value, channel) =>
              Math.abs(value - beforeSelection[point][channel]) > 15
          )
        )
      )
      .toBe(true)
    await scene.waitForExecutionDoneAfter(() => modelingDialog.submit())
    await editor.expectEditor.toContain('extrude(')
    await expect
      .poll(() =>
        scene.getProjectedEntities({
          kind: 'bodyFace',
          visible: true,
          limit: 1,
        })
      )
      .not.toEqual([])
    await waitForDisconnect()
    const beforeDelete = sockets.length

    await editor.openPane()
    const [face] = await scene.getProjectedEntities({
      kind: 'bodyFace',
      visible: true,
      limit: 1,
    })
    const viewport = await scene.streamWrapper.boundingBox()
    if (!face || !viewport) {
      throw new Error('Could not locate the extruded face')
    }
    const backgroundPoint = {
      x: Math.round(viewport.x + 20),
      y: Math.round(viewport.y + viewport.height / 2),
    }
    await page.mouse.click(backgroundPoint.x, backgroundPoint.y)
    await expectLocalSelection(page, [])
    const [background] = await getPixels(backgroundPoint, 1)
    const matchesBackground = async () => {
      const [pixel] = await getPixels(face, 1)
      return pixel.every((value, i) => Math.abs(value - background[i]) < 12)
    }
    expect(await matchesBackground()).toBe(false)

    await scene.waitForExecutionDoneAfter(async () => {
      await page.evaluate(() => {
        const { editorView } = window.app.singletons.kclManager
        const document = editorView.state.doc.toString()
        const endOfSketch = document.indexOf('\n}') + '\n}'.length
        editorView.dispatch({
          selection: { anchor: endOfSketch, head: document.length },
        })
      })
      await editor.codeContent.press('Backspace')
    })
    await waitForDisconnect()
    expect(sockets).toHaveLength(beforeDelete + 1)
    await expect.poll(matchesBackground).toBe(true)
    await expect
      .poll(() => scene.getProjectedEntities({ kind: 'bodyFace', limit: 1 }))
      .toEqual([])
    await expect
      .poll(() =>
        scene.getProjectedEntities({
          kind: 'sketchFace',
          visible: true,
          limit: 1,
        })
      )
      .not.toEqual([])
  }
)

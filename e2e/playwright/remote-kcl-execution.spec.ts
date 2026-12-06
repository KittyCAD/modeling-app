import { getPixelRGBs } from '@e2e/playwright/lib/imageAssertions'
import { resetView } from '@e2e/playwright/lib/sceneSupport'
import { expect, test as zooTest } from '@e2e/playwright/zoo-test'
import type {
  EngineCommand,
  KclExecutionCommand,
} from '@src/lang/std/artifactGraph'
import { DefaultLayoutPaneID } from '@src/lib/layout'
import { EXPERIMENTAL_POINT_AND_CLICK_FLAG } from '@src/lib/constants'

type ModelingFrame =
  | Exclude<EngineCommand, { type: KclExecutionCommand['type'] }>
  | KclExecutionCommand

const source = `@settings(kclVersion = 3.0, defaultLengthUnit = mm)

import height from "dimensions.kcl"

profile = sketch(on = XY) {
  bottom = line(start = [0, 0], end = [10, 0])
  right = line(start = [10, 0], end = [10, 10])
  top = line(start = [10, 10], end = [0, 10])
  left = line(start = [0, 10], end = [0, 0])
}
region001 = region(point = [5, 5], sketch = profile)
body001 = extrude(region001, length = height)

guide = sketch(on = XY) {
  line1 = line(start = [var -5mm, var -4mm], end = [var 5mm, var -4mm])
  horizontal(line1)
  arc1 = arc(
    start = [var 5mm, var -4mm],
    end = [var 9mm, var 0mm],
    center = [var 5mm, var 0mm],
  )
  coincident([line1.end, arc1.start])
  tangent([line1, arc1])
}

arcCenterX = -8mm
curves = sketch(on = XY) {
  curve = arc(
    start = [var -3mm, var 1mm],
    end = [var -8mm, var -4mm],
    center = [arcCenterX, var 1mm],
    direction = CW,
  )
  radius(curve, labelPosition = [-12mm, 6mm]) == height
  ring = circle(start = [var 13mm, var 0mm], center = [var 8mm, var 0mm])
  radius(ring) == height
}
`

type SketchFrame = Extract<KclExecutionCommand, { type: 'exec_kcl_sketch' }>
type ScreenPoint = { x: number; y: number }

const test = zooTest.extend<{
  retained: {
    commands: ModelingFrame[]
    replies: Map<string, boolean>
    handleCenter: (index: number) => Promise<ScreenPoint>
    drag: (
      point: ScreenPoint,
      dx: number,
      dy: number,
      beforeRelease?: () => Promise<void>,
      releaseSendsEdit?: boolean
    ) => Promise<SketchFrame | undefined>
  }
}>({
  retained: async (
    { page, homePage, scene, editor, folderSetupFn, fs },
    provideFixture
  ) => {
    const engineUrl = process.env.E2E_REMOTE_KCL_ENGINE_URL
    test.skip(!engineUrl, 'Set E2E_REMOTE_KCL_ENGINE_URL to a patched Engine.')
    if (!engineUrl) throw new Error('Missing patched Engine endpoint')

    const commands: ModelingFrame[] = []
    const replies = new Map<string, boolean>()
    const engineHost = new URL(engineUrl).host
    await folderSetupFn(async (dir) => {
      const project = await fs.join(dir, 'remote-kcl')
      await fs.mkdir(project, { recursive: true })
      await fs.writeFile(await fs.join(project, 'main.kcl'), new Uint8Array())
      await fs.writeFile(
        await fs.join(project, 'dimensions.kcl'),
        new TextEncoder().encode('export height = 5mm\n')
      )
    })
    page.on('websocket', (socket) => {
      if (new URL(socket.url()).host !== engineHost) return
      socket.on('framesent', ({ payload }) => {
        if (typeof payload === 'string') commands.push(JSON.parse(payload))
      })
      socket.on('framereceived', ({ payload }) => {
        if (typeof payload !== 'string') return
        const response = JSON.parse(payload)
        if (response.request_id && response.resp?.type === 'exec_kcl_project') {
          replies.set(
            response.request_id,
            response.success === true && Boolean(response.resp.data.result.Ok)
          )
        }
      })
    })
    await page.addInitScript((endpoint) => {
      const EngineSocket = window.WebSocket
      window.WebSocket = class extends EngineSocket {
        private dropNextSketchReply = false
        private interruptedRequestId: string | undefined
        private delayedExpressions = new Set<string>()

        override send(data: Parameters<WebSocket['send']>[0]) {
          if (typeof data === 'string') {
            const request = JSON.parse(data)
            if (
              request.type === 'exec_kcl_expression' &&
              sessionStorage.getItem('test:delay-engine-expressions')
            ) {
              this.delayedExpressions.add(request.request_id)
            }
            if (
              this.dropNextSketchReply &&
              request.type === 'exec_kcl_sketch'
            ) {
              this.interruptedRequestId = request.request_id
              this.dropNextSketchReply = false
            }
          }
          super.send(data)
        }

        constructor(url: string | URL, protocols?: string | string[]) {
          const parsed = new URL(url)
          if (parsed.pathname === '/ws/modeling/commands') {
            const override = new URL(endpoint)
            parsed.protocol = override.protocol
            parsed.host = override.host
          }
          super(parsed, protocols)
          if (parsed.pathname !== '/ws/modeling/commands') return

          const armDisconnect = () => {
            this.dropNextSketchReply = true
          }
          window.addEventListener('test:disconnect-after-sketch', armDisconnect)
          this.addEventListener(
            'close',
            () => {
              window.removeEventListener(
                'test:disconnect-after-sketch',
                armDisconnect
              )
            },
            { once: true }
          )
          this.addEventListener('message', (event: MessageEvent) => {
            if (typeof event.data !== 'string') return
            if (
              !this.interruptedRequestId &&
              this.delayedExpressions.size === 0
            )
              return
            const reply = JSON.parse(event.data)
            if (this.delayedExpressions.delete(reply.request_id)) {
              event.stopImmediatePropagation()
              setTimeout(() => {
                this.dispatchEvent(
                  new MessageEvent('message', { data: event.data })
                )
              }, 40)
              return
            }
            if (
              reply.request_id !== this.interruptedRequestId ||
              reply.resp?.type !== 'exec_kcl_project' ||
              !reply.resp.data.result.Ok
            )
              return
            // The live Engine has accepted the edit. Hide its reply from the
            // app and retire the socket before the client can commit it.
            event.stopImmediatePropagation()
            this.interruptedRequestId = undefined
            this.close(1000, 'Disconnect before sketch acknowledgement')
          })
        }
      }
    }, engineUrl)
    await page.setBodyDimensions({ width: 1200, height: 720 })
    await homePage.openProject('remote-kcl')
    await scene.settled()
    await page.evaluate(() => {
      window.app.settings.actor.send({
        type: 'set.modeling.executeKclOnEngine',
        data: { level: 'user', value: true },
      })
    })
    await expect
      .poll(() =>
        page.evaluate(
          () => window.app.settings.get().modeling.executeKclOnEngine.current
        )
      )
      .toBe(true)
    commands.length = 0
    await scene.waitForExecutionDoneAfter(() => editor.replaceCode('', source))
    await scene.waitForModelReady()
    const handles = page.locator('[data-handle="sketch-point-handle"]')
    const handleCenter = async (index: number) => {
      const handle = await handles.nth(index).boundingBox()
      if (!handle) throw new Error('The sketch handle is not visible.')
      return { x: handle.x + handle.width / 2, y: handle.y + handle.height / 2 }
    }
    const drag = async (
      { x, y }: { x: number; y: number },
      dx: number,
      dy: number,
      beforeRelease?: () => Promise<void>,
      releaseSendsEdit = true
    ) => {
      const initialCode = await editor.getCurrentCode()
      const sketchRequests = commands.filter(
        ({ type }) => type === 'exec_kcl_sketch'
      ).length
      await page.evaluate(() =>
        performance.clearMarks('prepared-sketch-drag-preview')
      )
      await page.mouse.move(x, y)
      await page.mouse.down()
      try {
        await page.mouse.move(x + dx, y + dy, { steps: 12 })
        await expect
          .poll(() =>
            page.evaluate(
              () =>
                performance.getEntriesByName('prepared-sketch-drag-preview')
                  .length
            )
          )
          .toBeGreaterThan(0)
        await expect(page.locator('.cm-content')).not.toHaveText(initialCode, {
          useInnerText: true,
        })
        expect(
          commands.filter(({ type }) => type === 'exec_kcl_sketch')
        ).toHaveLength(sketchRequests)
        await beforeRelease?.()
      } finally {
        await page.mouse.up()
      }
      if (!releaseSendsEdit) return
      await expect
        .poll(
          () => commands.filter(({ type }) => type === 'exec_kcl_sketch').length
        )
        .toBe(sketchRequests + 1)
      return commands.findLast((command) => command.type === 'exec_kcl_sketch')
    }
    await provideFixture({
      commands,
      replies,
      handleCenter,
      drag,
    })
  },
})

test.use({
  useTestSettings: true,
  userFeatures: [EXPERIMENTAL_POINT_AND_CLICK_FLAG],
})

test.describe(
  'Retained Engine sketch execution',
  { tag: ['@web', '@localRenderer'] },
  () => {
    test.setTimeout(120_000)

    test('runs imported geometry and commits locally previewed point and body drags', async ({
      page,
      scene,
      toolbar,
      retained,
    }) => {
      const { commands, replies, handleCenter, drag } = retained
      const handles = page.locator('[data-handle="sketch-point-handle"]')
      await toolbar.openFeatureTreePane()
      await expect(
        await toolbar.getFeatureTreeOperation('body001', 0)
      ).toBeVisible()
      await expect
        .poll(
          async () =>
            (await scene.getProjectedEntities({ kind: 'bodyFace', limit: 1 }))
              .length
        )
        .toBeGreaterThan(0)

      const project = commands.findLast(
        (command) => command.type === 'exec_kcl_project'
      )
      expect(project?.params?.retain_sketch_state).toBe(true)
      expect(project?.project.files.map((file) => file.path)).toContain(
        'dimensions.kcl'
      )
      expect(replies.get(project!.request_id)).toBe(true)
      const modelingCommands = commands.flatMap((command) =>
        command.type === 'modeling_cmd_batch_req'
          ? command.requests.map(({ cmd }) => cmd.type)
          : command.type === 'modeling_cmd_req'
            ? [command.cmd.type]
            : []
      )
      expect(modelingCommands).not.toContain('extrude')
      expect(modelingCommands).not.toContain('start_path')

      await resetView(scene)
      const fullRunsBeforeSketch = commands.filter(
        ({ type }) => type === 'exec_kcl_project'
      ).length
      await (await toolbar.getFeatureTreeOperation('guide', 0)).dblclick()
      await expect(toolbar.exitSketchBtn).toBeEnabled()
      const entry = commands.findLast(
        (command) => command.type === 'exec_kcl_sketch'
      )
      expect(entry?.params.base_request_id).toBe(project?.request_id)

      await expect(handles).toHaveCount(5)
      const commit = await drag(await handleCenter(0), 45, -35)
      expect(commit?.params.base_request_id).toBe(entry?.request_id)
      await expect.poll(() => replies.get(commit!.request_id)).toBe(true)
      expect(
        commands.filter(({ type }) => type === 'exec_kcl_project')
      ).toHaveLength(fullRunsBeforeSketch)
      const pointTool = page.getByTestId('point')
      await pointTool.click()
      await expect(pointTool).toHaveAttribute('aria-pressed', 'true')
      const [placePoint] = scene.makeMouseHelpers(0.75, 0.72, {
        format: 'ratio',
      })
      await placePoint()
      await expect(page.locator('.cm-content')).toContainText('point(at =')
      const pointCommit = commands.findLast(
        (command) => command.type === 'exec_kcl_sketch'
      )
      expect(pointCommit?.params.base_request_id).toBe(commit?.request_id)
      expect(replies.get(pointCommit!.request_id)).toBe(true)
      await pointTool.click()
      await expect(pointTool).toHaveAttribute('aria-pressed', 'false')
      await expect(handles).toHaveCount(6)
      const nextCommit = await drag(await handleCenter(5), -28, -25)
      expect(nextCommit?.params.base_request_id).toBe(pointCommit?.request_id)
      await expect.poll(() => replies.get(nextCommit!.request_id)).toBe(true)
      const standalonePoint = /\bpoint\(at = [^)]+\)/
      expect(nextCommit?.params.source.match(standalonePoint)?.[0]).not.toBe(
        pointCommit?.params.source.match(standalonePoint)?.[0]
      )
      const start = await handleCenter(0)
      const end = await handleCenter(1)
      const body = { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 }
      const bodyCommit = await drag(body, 0, -30)
      expect(bodyCommit?.params.base_request_id).toBe(nextCommit?.request_id)
      await expect.poll(() => replies.get(bodyCommit!.request_id)).toBe(true)
      await toolbar.exitSketch()
      await scene.waitForModelReady()
      await (await toolbar.getFeatureTreeOperation('curves', 0)).dblclick()
      await expect(toolbar.exitSketchBtn).toBeEnabled()
      await expect(handles).toHaveCount(5)
      const curvesEntry = commands.findLast(
        (command) => command.type === 'exec_kcl_sketch'
      )
      const arcStart = await handleCenter(0)
      const arcEnd = await handleCenter(1)
      const arcCenter = await handleCenter(2)
      const arcMidpoint = {
        x: arcCenter.x + (arcStart.x + arcEnd.x - 2 * arcCenter.x) / Math.SQRT2,
        y: arcCenter.y + (arcStart.y + arcEnd.y - 2 * arcCenter.y) / Math.SQRT2,
      }
      const arcCommit = await drag(arcMidpoint, 0, 38)
      expect(arcCommit?.params.base_request_id).toBe(curvesEntry?.request_id)
      await expect.poll(() => replies.get(arcCommit!.request_id)).toBe(true)
      expect(arcCommit?.params.source).toContain('center = [arcCenterX, var')
      expect(arcCommit?.params.source).toContain('direction = CW')
      expect(arcCommit?.params.source).toMatch(
        /radius\(curve, labelPosition = .*\) == height/
      )
      expect(arcCommit?.params.source).not.toContain(
        'labelPosition = [-12mm, 6mm]'
      )
      const circleStart = await handleCenter(3)
      const circleCenter = await handleCenter(4)
      const circleBody = {
        x: 2 * circleCenter.x - circleStart.x,
        y: 2 * circleCenter.y - circleStart.y,
      }
      const circleCommit = await drag(circleBody, -32, 19)
      expect(circleCommit?.params.base_request_id).toBe(arcCommit?.request_id)
      await expect.poll(() => replies.get(circleCommit!.request_id)).toBe(true)
      expect(circleCommit?.params.source).toContain('radius(ring) == height')

      const arcEndpointCommit = await drag(await handleCenter(0), 20, 25)
      expect(arcEndpointCommit?.params.base_request_id).toBe(
        circleCommit?.request_id
      )
      await expect
        .poll(() => replies.get(arcEndpointCommit!.request_id))
        .toBe(true)
      const circleHandleCommit = await drag(await handleCenter(3), 12, -28)
      expect(circleHandleCommit?.params.base_request_id).toBe(
        arcEndpointCommit?.request_id
      )
      await expect
        .poll(() => replies.get(circleHandleCommit!.request_id))
        .toBe(true)
    })

    test('applies a declared view and restores drag previews after a code edit', async ({
      page,
      scene,
      toolbar,
      editor,
      retained,
    }) => {
      const { commands, replies, drag, handleCenter } = retained
      const viewSource = `
front = view::named(
  "Engine Front",
  camera = view::oriented(view::Orientation::Front),
  baseline = view::Visibility::Show,
)
`
      await scene.waitForExecutionDoneAfter(() =>
        editor.replaceCode('', source + viewSource)
      )
      await toolbar.openPane(DefaultLayoutPaneID.NamedViews)
      const view = page
        .getByTestId('named-view-row')
        .filter({ hasText: 'Engine Front' })
      await view
        .getByRole('button', { name: 'Apply Engine Front', exact: true })
        .click()
      await expect(view).toHaveAttribute('data-active', 'true')

      const expression = await page.evaluate(async () => {
        const editor = window.app.project?.executingEditor.value
        if (!editor) throw new Error('Missing executing editor')
        const wasm = await editor.rustContext.wasmInstancePromise
        const [ast] = wasm.parse_wasm('result = height / 2')
        if (!ast) throw new Error('Could not parse expression input')
        const result = await editor.rustContext.evaluateExpression(ast)
        return result.variables.result
      })
      expect(expression).toMatchObject({ type: 'Number', value: 2.5 })
      expect(
        commands.findLast((command) => command.type === 'exec_kcl_expression')
      ).toMatchObject({
        base_request_id: commands.findLast(
          (command) => command.type === 'exec_kcl_project'
        )?.request_id,
      })

      await resetView(scene)
      await toolbar.openFeatureTreePane()
      await (await toolbar.getFeatureTreeOperation('guide', 0)).dblclick()
      await expect(toolbar.exitSketchBtn).toBeEnabled()
      const offset = commands.length
      await scene.waitForExecutionDoneAfter(() =>
        editor.replaceCodeByTyping('var -5mm, var -4mm', 'var -6mm, var -4mm')
      )
      const latest = () =>
        commands
          .slice(offset)
          .findLast((command) => command.type === 'exec_kcl_sketch')
      await expect
        .poll(() => replies.get(latest()?.request_id ?? ''))
        .toBe(true)
      const prepared = latest()!
      const project = commands
        .slice(offset)
        .findLast((command) => command.type === 'exec_kcl_project')
      expect(prepared.params.base_request_id).toBe(project?.request_id)
      const dragCommit = await drag(await handleCenter(0), 45, -35)
      expect(dragCommit?.params.base_request_id).toBe(prepared.request_id)
      await expect
        .poll(() => replies.get(dragCommit?.request_id ?? ''))
        .toBe(true)
    })

    test('submits the latest command expression with delayed Engine replies', async ({
      page,
      scene,
      toolbar,
      editor,
      cmdBar,
      retained,
    }) => {
      const parameterSource = source.replace(
        'body001 = extrude(region001, length = height)',
        'length001 = 5mm\nbody001 = extrude(region001, length = length001)'
      )
      await scene.waitForExecutionDoneAfter(() =>
        editor.replaceCode('', parameterSource)
      )
      await toolbar.openFeatureTreePane()
      await (await toolbar.getFeatureTreeOperation('length001', 0)).dblclick()
      const input = cmdBar.argumentInput.locator('[contenteditable]')
      await expect(input).toHaveText('5mm')
      await expect(page.locator('#arg-form')).toHaveAttribute(
        'data-can-submit',
        'true'
      )
      await page.evaluate(() =>
        sessionStorage.setItem('test:delay-engine-expressions', '1')
      )
      const count = retained.commands.length
      await input.fill('height / 3')
      await input.fill('height / 2')
      await input.evaluate((element) =>
        element.closest('form')?.requestSubmit()
      )
      await expect(page.locator('#review-form')).toBeVisible()
      await expect(
        page.getByTestId('header-arg-value').filter({ hasText: '2.5' })
      ).toBeVisible()
      const evaluations = retained.commands
        .slice(count)
        .filter((command) => command.type === 'exec_kcl_expression')
      expect(evaluations).toHaveLength(1)
      expect(evaluations[0]?.source).toContain('height / 2')
    })

    test('previews a dimension, trims a line, and deletes a feature in Engine mode', async ({
      page,
      scene,
      toolbar,
      editor,
      retained,
    }) => {
      const { commands, replies } = retained
      const currentCode = () =>
        page.evaluate(
          () => window.app.project?.executingEditor.value?.code ?? ''
        )
      await toolbar.openFeatureTreePane()
      const body = await toolbar.getFeatureTreeOperation('body001', 0)
      const deleteOffset = commands.length
      await body.click()
      await page.keyboard.press('Delete')
      await expect(body).toBeHidden()
      await expect(page.locator('.cm-content')).not.toContainText('body001 =')
      await expect
        .poll(() => {
          const run = commands
            .slice(deleteOffset)
            .findLast((command) => command.type === 'exec_kcl_project')
          return replies.get(run?.request_id ?? '')
        })
        .toBe(true)

      const sketchSource = `@settings(kclVersion = 3.0)
dimensionSketch = sketch(on = XY) {
  p = point(at = [var -8mm, var -4mm])
  q = point(at = [var 8mm, var 4mm])
}
trimSketch = sketch(on = XY) {
  horizontalLine = line(start = [var -10mm, var 0mm], end = [var 10mm, var 0mm])
  verticalLine = line(start = [var 0mm, var -8mm], end = [var 0mm, var 8mm])
}
`
      await scene.waitForExecutionDoneAfter(() =>
        editor.replaceCode('', sketchSource)
      )
      await resetView(scene)
      await (
        await toolbar.getFeatureTreeOperation('dimensionSketch', 0)
      ).dblclick()
      await expect(toolbar.exitSketchBtn).toBeEnabled()
      const p = await retained.handleCenter(0)
      const q = await retained.handleCenter(1)
      await page.getByTestId('Dimension').click()
      await page.mouse.click(p.x, p.y)
      await page.mouse.click(q.x, q.y)
      const x = (p.x + q.x) / 2
      const y = Math.min(p.y, q.y) - 22
      await page.mouse.move(x, y)
      const code = page.locator('.cm-content')
      await expect(code).toContainText('horizontalDistance(')
      const draft = await currentCode()
      const requestsBeforeLabelMove = commands.filter(
        (command) => command.type === 'exec_kcl_sketch'
      ).length
      await page.mouse.move(x + 12, y - 16)
      await expect.poll(currentCode).not.toBe(draft)
      expect(
        commands.filter((command) => command.type === 'exec_kcl_sketch')
      ).toHaveLength(requestsBeforeLabelMove)

      await page.mouse.move(Math.max(p.x, q.x) + 30, y - 16)
      await expect(code).toContainText('distance([p, q]')
      await page.mouse.move(x + 12, y - 16)
      await expect(code).toContainText('horizontalDistance(')
      const requestsBeforePlacement = commands.filter(
        (command) => command.type === 'exec_kcl_sketch'
      ).length
      await page.mouse.click(x + 12, y - 16)
      await expect
        .poll(
          () =>
            commands.filter((command) => command.type === 'exec_kcl_sketch')
              .length
        )
        .toBeGreaterThan(requestsBeforePlacement)
      await expect
        .poll(() => {
          const request = commands.findLast(
            (command) => command.type === 'exec_kcl_sketch'
          )
          return replies.get(request?.request_id ?? '')
        })
        .toBe(true)
      await toolbar.exitSketch()
      await scene.waitForModelReady()

      await (await toolbar.getFeatureTreeOperation('trimSketch', 0)).dblclick()
      await expect(toolbar.exitSketchBtn).toBeEnabled()
      const left = await retained.handleCenter(0)
      const right = await retained.handleCenter(1)
      const cutX = (left.x * 3 + right.x) / 4
      const cutY = (left.y * 3 + right.y) / 4
      await page.getByTestId('trim').click()
      const beforeTrim = await currentCode()
      await page.mouse.move(cutX, cutY - 12)
      await page.mouse.down()
      await page.mouse.move(cutX, cutY + 12, { steps: 12 })
      await page.mouse.up()
      await expect.poll(() => currentCode()).not.toBe(beforeTrim)
      const trimmed = await currentCode()
      expect(trimmed).not.toContain(
        'horizontalLine = line(start = [var -10mm, var 0mm]'
      )
      expect(trimmed).toContain('verticalLine = line(')
      await page.keyboard.press('ControlOrMeta+z')
      await expect.poll(currentCode).toBe(beforeTrim)
    })

    for (const disconnect of [
      'while previewing',
      'after Engine accepts the edit',
    ] as const) {
      test(`restores the last confirmed sketch when disconnected ${disconnect}`, async ({
        page,
        scene,
        toolbar,
        retained,
      }) => {
        const { commands, replies, handleCenter, drag } = retained
        await resetView(scene)
        const openSketch = async () => {
          await (await toolbar.getFeatureTreeOperation('guide', 0)).dblclick()
          await expect(toolbar.exitSketchBtn).toBeEnabled()
          await expect(
            page.locator('[data-handle="sketch-point-handle"]')
          ).toHaveCount(5)
        }
        await openSketch()
        const confirmed = await drag(await handleCenter(0), 45, -35)
        expect(confirmed).toBeDefined()
        await expect.poll(() => replies.get(confirmed!.request_id)).toBe(true)
        await expect
          .poll(() =>
            page.evaluate(() => window.app.project?.executingEditor.value?.code)
          )
          .toBe(confirmed!.params.source)
        const requestOffset = commands.length
        const afterRelease = disconnect === 'after Engine accepts the edit'
        const interrupted = await drag(
          await handleCenter(0),
          -32,
          18,
          () =>
            page.evaluate((afterRelease) => {
              if (afterRelease) {
                window.dispatchEvent(new Event('test:disconnect-after-sketch'))
                return
              }
              const socket =
                window.app.project?.executingEditor.value?.engineCommandManager
                  .connection?.websocket
              if (socket?.readyState !== WebSocket.OPEN)
                throw new Error('The real Engine socket is not open.')
              socket.close(1000, 'Disconnect during sketch preview')
            }, afterRelease),
          afterRelease
        )

        if (afterRelease) {
          expect(interrupted?.params.base_request_id).toBe(
            confirmed?.request_id
          )
          expect(interrupted?.params.source).not.toBe(confirmed?.params.source)
          // Chrome sees the success on the wire even though the app never
          // receives it through its WebSocket listener.
          await expect
            .poll(() => replies.get(interrupted!.request_id))
            .toBe(true)
        }
        await expect(toolbar.exitSketchBtn).toBeHidden()
        await scene.waitForModelReady()
        const rebuiltProject = () =>
          commands
            .slice(requestOffset)
            .findLast((command) => command.type === 'exec_kcl_project')
        await expect
          .poll(() => replies.get(rebuiltProject()?.request_id ?? ''))
          .toBe(true)
        const rebuilt = rebuiltProject()
        expect(rebuilt).toBeDefined()
        const entrypoint = rebuilt!.project.files.find(
          (file) => file.path === rebuilt!.project.entrypoint
        )
        expect(Buffer.from(entrypoint!.contents).toString('utf8')).toBe(
          confirmed!.params.source
        )
        expect(
          commands
            .slice(requestOffset)
            .filter((command) => command.type === 'exec_kcl_sketch')
        ).toHaveLength(afterRelease ? 1 : 0)
        await expect
          .poll(() =>
            page.evaluate(() => window.app.project?.executingEditor.value?.code)
          )
          .toBe(confirmed!.params.source)
        await openSketch()
        const reopened = commands.findLast(
          (command) => command.type === 'exec_kcl_sketch'
        )
        expect(reopened?.params.base_request_id).toBe(rebuilt?.request_id)
        const recovered = await drag(await handleCenter(0), 20, 20)
        expect(recovered?.params.base_request_id).toBe(reopened?.request_id)
        await expect.poll(() => replies.get(recovered!.request_id)).toBe(true)
      })
    }

    test('undoes and redoes a committed drag in the retained session', async ({
      page,
      scene,
      toolbar,
      retained,
    }) => {
      const { commands, replies, handleCenter, drag } = retained
      await resetView(scene)
      await (await toolbar.getFeatureTreeOperation('guide', 0)).dblclick()
      await expect(toolbar.exitSketchBtn).toBeEnabled()
      const lastSketch = () =>
        commands.findLast((command) => command.type === 'exec_kcl_sketch')
      await expect
        .poll(() => replies.get(lastSketch()?.request_id ?? ''))
        .toBe(true)
      const currentCode = () =>
        page.evaluate(() => window.app.project?.executingEditor.value?.code)
      const before = (await drag(await handleCenter(0), 45, -35))!
      await expect.poll(currentCode).toBe(before.params.source)
      const committed = (await drag(await handleCenter(0), -32, 18))!
      expect(committed.params.source).not.toBe(before.params.source)
      await expect.poll(() => replies.get(committed.request_id)).toBe(true)
      await expect.poll(currentCode).toBe(committed.params.source)
      const projectRuns = commands.filter(
        ({ type }) => type === 'exec_kcl_project'
      ).length

      await page.keyboard.press('ControlOrMeta+z')
      await expect
        .poll(() => lastSketch()?.params.base_request_id)
        .toBe(committed.request_id)
      const undo = lastSketch()!
      await expect.poll(() => replies.get(undo.request_id)).toBe(true)
      expect(undo.params.source).toBe(before.params.source)
      await expect.poll(currentCode).toBe(before.params.source)

      await page.keyboard.press('ControlOrMeta+Shift+z')
      await expect
        .poll(() => lastSketch()?.params.base_request_id)
        .toBe(undo.request_id)
      const redo = lastSketch()!
      await expect.poll(() => replies.get(redo.request_id)).toBe(true)
      expect(redo.params.source).toBe(committed.params.source)
      await expect.poll(currentCode).toBe(committed.params.source)
      expect(
        commands.filter(({ type }) => type === 'exec_kcl_project')
      ).toHaveLength(projectRuns)
    })

    test('cancels, undoes, redoes and drags the first spline', async ({
      page,
      scene,
      toolbar,
      retained,
    }) => {
      const { commands, replies, handleCenter, drag } = retained
      await resetView(scene)
      await (await toolbar.getFeatureTreeOperation('guide', 0)).dblclick()
      await expect(toolbar.exitSketchBtn).toBeEnabled()
      const code = page.locator('.cm-content')
      await expect(code).not.toContainText('experimentalFeatures = allow')
      const spline = page.getByTestId('spline')
      await spline.click()
      const [first] = scene.makeMouseHelpers(0.45, 0.35, { format: 'ratio' })
      const [second] = scene.makeMouseHelpers(0.55, 0.3, { format: 'ratio' })
      const [third, moveToThird] = scene.makeMouseHelpers(0.63, 0.39, {
        format: 'ratio',
      })
      const previewFirstSpline = async () => {
        await first()
        await second()
        await moveToThird()
        await expect(code).toContainText('controlPointSpline(')
        await expect(code).toContainText('experimentalFeatures = allow')
      }
      const expectCheckpoint = async (
        restore: () => Promise<void>,
        hasSpline: boolean
      ) => {
        const offset = commands.length
        await restore()
        const project = () =>
          commands
            .slice(offset)
            .find((command) => command.type === 'exec_kcl_project')
        await expect
          .poll(() => replies.get(project()?.request_id ?? ''))
          .toBe(true)
        const entrypoint = project()!.project.files.find(
          (file) => file.path === project()!.project.entrypoint
        )
        const source = Buffer.from(entrypoint!.contents).toString('utf8')
        expect(source.includes('controlPointSpline(')).toBe(hasSpline)
        expect(source.includes('experimentalFeatures = allow')).toBe(hasSpline)
        const restoredSketch = () =>
          commands
            .slice(offset)
            .find((command) => command.type === 'exec_kcl_sketch')
        await expect
          .poll(() => replies.get(restoredSketch()?.request_id ?? ''))
          .toBe(true)
        expect(restoredSketch()?.params.base_request_id).toBe(
          project()?.request_id
        )
        await expect
          .poll(() =>
            page.evaluate(() => window.app.project?.executingEditor.value?.code)
          )
          .toBe(source)
        await expect(toolbar.exitSketchBtn).toBeEnabled()
        return restoredSketch()!
      }

      await previewFirstSpline()
      await expectCheckpoint(() => page.keyboard.press('Escape'), false)
      await previewFirstSpline()
      await third()
      await spline.click()
      await expect(code).toContainText('controlPointSpline(')
      await expect(spline).toHaveAttribute('aria-pressed', 'false')

      await expectCheckpoint(
        () => page.keyboard.press('ControlOrMeta+z'),
        false
      )
      const redo = await expectCheckpoint(
        () => page.keyboard.press('ControlOrMeta+Shift+z'),
        true
      )
      const handles = page.locator('[data-handle="sketch-point-handle"]')
      await expect(handles).toHaveCount(8)
      const [start, control, end] = await Promise.all(
        [5, 6, 7].map(handleCenter)
      )
      // With three controls, the midpoint on the quadratic curve lies
      // away from its handles and the two edges of the control polygon.
      const body = {
        x: (start.x + 2 * control.x + end.x) / 4,
        y: (start.y + 2 * control.y + end.y) / 4,
      }
      const splineControls = () => Promise.all([5, 6, 7].map(handleCenter))
      let previewControls: ScreenPoint[] = []
      const nextDrag = await drag(body, 32, -25, async () => {
        previewControls = await splineControls()
        const dx = previewControls[0].x - start.x
        const dy = previewControls[0].y - start.y
        expect(dx).toBeGreaterThan(10)
        expect(dy).toBeLessThan(-10)
        for (const [index, before] of [control, end].entries()) {
          const after = previewControls[index + 1]
          expect(after.x - before.x).toBeCloseTo(dx, 0)
          expect(after.y - before.y).toBeCloseTo(dy, 0)
        }
      })
      expect(nextDrag?.params.base_request_id).toBe(redo.request_id)
      expect(nextDrag?.params.source).not.toBe(redo.params.source)
      await expect
        .poll(() => replies.get(nextDrag?.request_id ?? ''))
        .toBe(true)
      await expect
        .poll(() =>
          page.evaluate(() => window.app.project?.executingEditor.value?.code)
        )
        .toBe(nextDrag!.params.source)
      const committedControls = await splineControls()
      for (const [index, preview] of previewControls.entries()) {
        expect(committedControls[index].x).toBeCloseTo(preview.x, 0)
        expect(committedControls[index].y).toBeCloseTo(preview.y, 0)
      }

      const controlCommit = await drag(committedControls[1], 10, -30)
      expect(controlCommit?.params.base_request_id).toBe(nextDrag?.request_id)
      await expect.poll(() => replies.get(controlCommit!.request_id)).toBe(true)
      expect(controlCommit?.params.source).not.toBe(nextDrag?.params.source)
      const editedControls = await splineControls()
      expect(editedControls[0]).toEqual(committedControls[0])
      expect(editedControls[2]).toEqual(committedControls[2])
      expect(editedControls[1].y).toBeLessThan(committedControls[1].y - 12)
    })

    test('places tangential and three-point arcs on the retained revision', async ({
      page,
      scene,
      toolbar,
      retained,
    }) => {
      const { commands, replies, handleCenter } = retained
      await resetView(scene)
      await (await toolbar.getFeatureTreeOperation('guide', 0)).dblclick()
      await expect(toolbar.exitSketchBtn).toBeEnabled()
      await expect(
        page.locator('[data-handle="sketch-point-handle"]')
      ).toHaveCount(5)
      const currentCode = () =>
        page.evaluate(
          () => window.app.project?.executingEditor.value?.code ?? ''
        )
      const guideCode = async () =>
        (await currentCode())
          .split('guide = sketch(on = XY) {')[1]
          ?.split('arcCenterX')[0] ?? ''
      const count = async (text: RegExp) =>
        ((await guideCode()).match(text) ?? []).length
      const click = async (x: number, y: number) => {
        const [clickAt, moveTo] = scene.makeMouseHelpers(x, y, {
          format: 'ratio',
        })
        await moveTo()
        await clickAt()
      }
      const lastEdit = () =>
        commands.findLast((command) => command.type === 'exec_kcl_sketch')
      const projectRuns = commands.filter(
        ({ type }) => type === 'exec_kcl_project'
      ).length

      await toolbar.selectTangentialArc()
      const start = await handleCenter(0)
      await page.mouse.move(start.x, start.y)
      await page.mouse.click(start.x, start.y)
      await expect.poll(() => count(/arc\(/g)).toBe(2)
      const beforeTangentPreview = await guideCode()
      const [, moveTangent] = scene.makeMouseHelpers(0.36, 0.7, {
        format: 'ratio',
      })
      await moveTangent()
      await expect.poll(guideCode).not.toBe(beforeTangentPreview)
      await click(0.34, 0.67)
      await expect.poll(() => count(/tangent\(/g)).toBe(2)
      await expect.poll(() => count(/coincident\(/g)).toBe(2)
      await expect
        .poll(() => replies.get(lastEdit()?.request_id ?? ''))
        .toBe(true)
      await expect.poll(currentCode).toBe(lastEdit()!.params.source)

      await toolbar.selectThreePointArc()
      await click(0.62, 0.26)
      await expect.poll(() => count(/\bpoint\(/g)).toBe(1)
      await click(0.7, 0.2)
      await expect.poll(() => count(/arc\(/g)).toBe(3)
      const beforeThreePointPreview = await guideCode()
      const [, moveThreePoint] = scene.makeMouseHelpers(0.78, 0.27, {
        format: 'ratio',
      })
      await moveThreePoint()
      await expect.poll(guideCode).not.toBe(beforeThreePointPreview)
      await click(0.8, 0.3)
      await expect.poll(() => count(/\bpoint\(/g)).toBe(0)
      await expect
        .poll(() => replies.get(lastEdit()?.request_id ?? ''))
        .toBe(true)
      await expect.poll(currentCode).toBe(lastEdit()!.params.source)
      expect(
        commands.filter(({ type }) => type === 'exec_kcl_project')
      ).toHaveLength(projectRuns)
    })

    for (const rectangle of ['center', 'angled'] as const) {
      test(`previews and places the ${rectangle} rectangle`, async ({
        page,
        scene,
        toolbar,
        retained,
      }) => {
        const { commands, replies } = retained
        await resetView(scene)
        await toolbar.openFeatureTreePane()
        await toolbar.startSketchOnDefaultPlane('Top plane')
        await page
          .getByRole('button', { name: 'caret down rectangles:' })
          .click()
        await page.getByTestId(`dropdown-${rectangle}-rectangle`).click()

        const tool = page.getByTestId(`${rectangle}-rectangle`)
        await expect(tool).toHaveAttribute('aria-pressed', 'true')
        const position = (x: number, y: number) =>
          scene.makeMouseHelpers(x, y, { format: 'ratio' })
        const [first, moveFirst] = position(0.69, 0.73)
        const [second, moveSecond] = position(0.83, 0.62)
        const [third, moveThird] = position(0.75, 0.44)
        const lastEdit = () =>
          commands.findLast((command) => command.type === 'exec_kcl_sketch')
        const currentCode = () =>
          page.evaluate(
            () => window.app.project?.executingEditor.value?.code ?? ''
          )
        const lineCount = async () => {
          const sketch =
            (await currentCode()).split(' = sketch(on =').at(-1) ?? ''
          return (sketch.match(/line\(start =/g) ?? []).length
        }

        const beforeFirst = lastEdit()?.request_id
        await moveFirst()
        await first()
        await expect.poll(() => lastEdit()?.request_id).not.toBe(beforeFirst)
        const expectedLines = rectangle === 'center' ? 6 : 4
        await expect
          .poll(async () => {
            await moveSecond()
            return lineCount()
          })
          .toBe(expectedLines)
        await second()
        if (rectangle === 'angled') {
          const baseline = await currentCode()
          await expect
            .poll(async () => {
              await moveThird()
              return currentCode()
            })
            .not.toBe(baseline)
          await third()
        }
        await tool.click()
        await expect(tool).toHaveAttribute('aria-pressed', 'false')
        await expect.poll(lineCount).toBe(expectedLines)
        await expect
          .poll(() => replies.get(lastEdit()?.request_id ?? ''))
          .toBe(true)
        await expect.poll(currentCode).toBe(lastEdit()!.params.source)
        expect(lastEdit()?.params.source).toMatch(/coincident\(/)
        const placedSource = lastEdit()!.params.source
        const requestOffset = commands.length
        await toolbar.exitSketch()
        await scene.waitForModelReady()
        const projectRun = () =>
          commands
            .slice(requestOffset)
            .find((command) => command.type === 'exec_kcl_project')
        await expect
          .poll(() => replies.get(projectRun()?.request_id ?? ''))
          .toBe(true)
        const entrypoint = projectRun()!.project.files.find(
          (file) => file.path === projectRun()!.project.entrypoint
        )
        expect(Buffer.from(entrypoint!.contents).toString('utf8')).toBe(
          placedSource
        )
      })
    }

    test('draws segments and renders drafts on the canvas before placement', async ({
      page,
      scene,
      editor,
      toolbar,
      retained,
    }) => {
      const { commands, replies } = retained
      await resetView(scene)
      await toolbar.openFeatureTreePane()
      await toolbar.startSketchOnDefaultPlane('Top plane')

      const code = page.locator('.cm-content')
      const newSketchCode = async () =>
        (await editor.getCurrentCode()).split(' = sketch(on =').at(-1) ?? ''
      const position = (x: number, y: number) =>
        scene.makeMouseHelpers(x, y, { format: 'ratio' })
      const draw = async (x: number, y: number) => {
        const [click, move] = position(x, y)
        await move()
        await click()
      }

      const pixel = getPixelRGBs(page)
      const hasDraftStroke = async ({ x, y }: { x: number; y: number }) =>
        (await pixel({ x: Math.round(x), y: Math.round(y) }, 6)).some(
          ([r, g, b]) =>
            r >= 105 && r <= 155 && Math.abs(r - g) <= 3 && Math.abs(r - b) <= 3
        )
      const screenPoint = (x: number, y: number) =>
        scene.convertPagePositionToStream(x, y, 'ratio')
      const midpoint = (
        a: { x: number; y: number },
        b: { x: number; y: number }
      ) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })

      await toolbar.lineBtn.click()
      await draw(0.35, 0.42)
      await expect.poll(newSketchCode).toContain('line(start =')
      const beforeLineMotion = await newSketchCode()
      const sketchRequestCount = () =>
        commands.filter(({ type }) => type === 'exec_kcl_sketch').length
      const requestsBeforeLineMotion = sketchRequestCount()
      const lineStart = await screenPoint(0.35, 0.42)
      const [, moveLine] = position(0.48, 0.48)
      const firstLineMidpoint = midpoint(
        lineStart,
        await screenPoint(0.48, 0.48)
      )
      await expect.poll(() => hasDraftStroke(firstLineMidpoint)).toBe(false)
      await moveLine()
      await expect.poll(newSketchCode).not.toBe(beforeLineMotion)
      await expect.poll(() => hasDraftStroke(firstLineMidpoint)).toBe(true)
      const [, moveLineAgain] = position(0.44, 0.55)
      const secondLineMidpoint = midpoint(
        lineStart,
        await screenPoint(0.44, 0.55)
      )
      await moveLineAgain()
      await expect.poll(() => hasDraftStroke(secondLineMidpoint)).toBe(true)
      await expect.poll(() => hasDraftStroke(firstLineMidpoint)).toBe(false)
      expect(sketchRequestCount()).toBe(requestsBeforeLineMotion)
      const lineCount = async () =>
        (await newSketchCode()).match(/line\(start =/g)?.length
      const moveUntilLineCount = async (
        x: number,
        y: number,
        count: number
      ) => {
        const [, moveToDraft] = position(x, y)
        await expect
          .poll(async () => {
            await moveToDraft()
            return lineCount()
          })
          .toBe(count)
      }
      await draw(0.5, 0.46)
      await moveUntilLineCount(0.53, 0.56, 2)
      await draw(0.54, 0.6)
      await moveUntilLineCount(0.58, 0.68, 3)
      await page.keyboard.press('Escape')
      await expect
        .poll(
          async () => (await newSketchCode()).match(/line\(start =/g)?.length
        )
        .toBe(2)

      await page.keyboard.press('a')
      await expect(page.getByTestId('center-arc')).toHaveAttribute(
        'aria-pressed',
        'true'
      )
      await draw(0.25, 0.68)
      await draw(0.34, 0.68)
      await expect.poll(newSketchCode).toContain('arc(start =')
      const beforeArcMotion = await newSketchCode()
      const [, moveArc] = position(0.25, 0.59)
      const draftArcCenter = await screenPoint(0.25, 0.68)
      const draftArcStart = await screenPoint(0.34, 0.68)
      const radius = draftArcStart.x - draftArcCenter.x
      const draftArcMidpoint = {
        x: draftArcCenter.x + radius / Math.SQRT2,
        y: draftArcCenter.y - radius / Math.SQRT2,
      }
      await expect.poll(() => hasDraftStroke(draftArcMidpoint)).toBe(false)
      await moveArc()
      await expect.poll(newSketchCode).not.toBe(beforeArcMotion)
      await expect.poll(() => hasDraftStroke(draftArcMidpoint)).toBe(true)
      await draw(0.31, 0.57)
      await expect(page.getByTestId('center-arc')).toBeEnabled()
      await page.getByTestId('center-arc').click()
      await expect.poll(newSketchCode).toContain('arc(start =')

      await toolbar.circleBtn.click()
      await draw(0.69, 0.58)
      await expect.poll(newSketchCode).toContain('circle(start =')
      const beforeCircleMotion = await newSketchCode()
      const circleCenter = await screenPoint(0.69, 0.58)
      const circleStroke = async (x: number, y: number) => {
        const edge = await screenPoint(x, y)
        return {
          x:
            circleCenter.x +
            Math.hypot(edge.x - circleCenter.x, edge.y - circleCenter.y),
          y: circleCenter.y,
        }
      }
      const firstCircleStroke = await circleStroke(0.75, 0.63)
      await expect.poll(() => hasDraftStroke(firstCircleStroke)).toBe(false)
      const [, moveCircle] = position(0.75, 0.63)
      await moveCircle()
      await expect.poll(newSketchCode).not.toBe(beforeCircleMotion)
      await expect.poll(() => hasDraftStroke(firstCircleStroke)).toBe(true)
      const [, resizeCircle] = position(0.79, 0.65)
      await resizeCircle()
      const secondCircleStroke = await circleStroke(0.79, 0.65)
      await expect.poll(() => hasDraftStroke(secondCircleStroke)).toBe(true)
      await expect.poll(() => hasDraftStroke(firstCircleStroke)).toBe(false)
      await draw(0.76, 0.62)
      await toolbar.circleBtn.click()
      await expect.poll(newSketchCode).toContain('circle(start =')

      await toolbar.rectangleBtn.click()
      await expect(toolbar.rectangleBtn).toHaveAttribute('aria-pressed', 'true')
      await draw(0.69, 0.73)
      const rectangleStart = await screenPoint(0.69, 0.73)
      const rectangleStroke = async (x: number, y: number) => {
        const opposite = await screenPoint(x, y)
        return { x: (rectangleStart.x + opposite.x) / 2, y: opposite.y }
      }
      const firstRectangleStroke = await rectangleStroke(0.81, 0.83)
      await expect.poll(() => hasDraftStroke(firstRectangleStroke)).toBe(false)
      await moveUntilLineCount(0.81, 0.83, 6)
      await expect.poll(() => hasDraftStroke(firstRectangleStroke)).toBe(true)
      const [, resizeRectangle] = position(0.85, 0.88)
      await resizeRectangle()
      const secondRectangleStroke = await rectangleStroke(0.85, 0.88)
      await expect.poll(() => hasDraftStroke(secondRectangleStroke)).toBe(true)
      await expect.poll(() => hasDraftStroke(firstRectangleStroke)).toBe(false)
      await draw(0.82, 0.82)
      await toolbar.rectangleBtn.click()

      const spline = page.getByTestId('spline')
      await spline.click()
      await draw(0.16, 0.24)
      await draw(0.3, 0.22)
      const splineStart = await screenPoint(0.16, 0.24)
      const splineControl = await screenPoint(0.3, 0.22)
      // With three controls the draft is a quadratic Bézier. Sample its curve
      // midpoint, away from the control polygon and the pointer.
      const splineStroke = async (x: number, y: number) => {
        const end = await screenPoint(x, y)
        return midpoint(
          midpoint(splineStart, splineControl),
          midpoint(splineControl, end)
        )
      }
      const firstSplineStroke = await splineStroke(0.36, 0.3)
      await expect.poll(() => hasDraftStroke(firstSplineStroke)).toBe(false)
      const [, moveSpline] = position(0.36, 0.3)
      await moveSpline()
      await expect.poll(newSketchCode).toContain('controlPointSpline(')
      await expect.poll(() => hasDraftStroke(firstSplineStroke)).toBe(true)
      const [, reshapeSpline] = position(0.43, 0.39)
      await reshapeSpline()
      const secondSplineStroke = await splineStroke(0.43, 0.39)
      await expect.poll(() => hasDraftStroke(secondSplineStroke)).toBe(true)
      await expect.poll(() => hasDraftStroke(firstSplineStroke)).toBe(false)
      await draw(0.4, 0.34)
      await expect(code).toContainText('experimentalFeatures = allow')
      await page.keyboard.press('Escape')
      await expect.poll(newSketchCode).toContain('controlPointSpline(')

      await toolbar.exitSketch()
      await scene.waitForModelReady()
      const lastProject = commands.findLast(
        (command) => command.type === 'exec_kcl_project'
      )
      expect(lastProject?.params?.retain_sketch_state).toBe(true)
      expect([...replies.values()]).not.toContain(false)
    })
  }
)

import { cp } from 'node:fs/promises'
import { resolve } from 'node:path'
import { expect, test } from '@e2e/playwright/zoo-test'
import { decode } from '@msgpack/msgpack'
import { DefaultLayoutPaneID } from '@src/lib/layout/configs/default'

test.use({ mockApiRoutes: false })
test.skip(
  process.env.ZDS_TEST_FRUIT_LOOPS !== '1' || process.env.TARGET === 'web',
  'Opt-in Zoo dev test with a local Fruit Loops worker.'
)

test(
  'Zookeeper reviews and verifies an authorized pocket change with local Fruit Loops',
  { tag: ['@desktop', '@zookeeper', '@localRenderer'] },
  async ({ tronApp, page, homePage, scene, toolbar, copilot, editor }) => {
    test.skip(!tronApp, 'Requires the desktop app.')
    test.setTimeout(360_000)
    if (!tronApp) return

    const commands = new Map<string, string>()
    const outcomes: { command: string; result: unknown }[] = []
    page.on('websocket', (socket) => {
      const url = new URL(socket.url())
      if (url.host !== 'api.dev.zoo.dev' || url.pathname !== '/ws/ml/copilot')
        return
      socket.on('framereceived', ({ payload }) => {
        const frame =
          typeof payload === 'string' ? JSON.parse(payload) : decode(payload)
        const request = frame?.client_command_request
        if (typeof request?.request_id === 'string') {
          commands.set(request.request_id, request.command_id)
        }
      })
      socket.on('framesent', ({ payload }) => {
        if (typeof payload !== 'string') return
        const frame = JSON.parse(payload)
        if (
          frame.type === 'client_command_response' &&
          frame.status === 'succeeded'
        ) {
          const command = commands.get(frame.request_id)
          if (command) outcomes.push({ command, result: frame.result })
        }
      })
    })
    await cp(
      resolve('dev-docs/fruit-loops-example'),
      resolve(tronApp.projectDirName, 'fruit-loops-example'),
      { recursive: true }
    )
    await page.reload()
    await homePage.openProject('fruit-loops-example')
    await scene.settled()
    await toolbar.openPane(DefaultLayoutPaneID.Zookeeper)

    const send = async (message: string) => {
      await copilot.conversationInput.fill(message)
      await expect(copilot.submitButton).toBeEnabled({ timeout: 90_000 })
      await copilot.submitButton.click()
    }
    const lastReply = page.getByTestId('ml-response-chat-bubble').last()
    const results = (command: string) =>
      outcomes
        .filter((outcome) => outcome.command === command)
        .map(({ result }) => result)

    await send(
      'Review the original pocket against CNC rule 32 using a 1.5 mm cutter. Inspect the measured finding and its KCL evidence, then propose a change that preserves the stock height and footprint. Keep the design as it is for this review.'
    )
    await expect
      .poll(() => results('fruit_loops.analyze'), { timeout: 90_000 })
      .not.toHaveLength(0)
    await expect
      .poll(() => results('fruit_loops.query'), { timeout: 90_000 })
      .toContainEqual(
        expect.objectContaining({
          rule_id: '32',
          status: 'flagged',
          measurements: expect.objectContaining({ local_depth_mm: 7 }),
          faces: expect.arrayContaining([
            expect.objectContaining({
              face_uuid: expect.any(String),
              kcl_references: expect.arrayContaining([
                expect.objectContaining({
                  role: 'candidate_input',
                  file: 'main.kcl',
                  line_start: 18,
                }),
              ]),
            }),
          ]),
        })
      )
    await expect(lastReply).toContainText(/4\.6[67]|4\.7/, { timeout: 90_000 })
    await expect(editor.codeContent).toContainText('pocketFloor = 7mm')

    await send(
      'I authorize changing only pocketFloor from 7 mm to 9 mm. Keep the stock height and footprint. After applying the edit, run the same 1.5 mm cutter analysis and compare Rule 32 to the original report. Give me the measured before and after ratios.'
    )
    await expect(editor.codeContent).toContainText('pocketFloor = 9mm', {
      timeout: 120_000,
    })
    await expect
      .poll(() => results('fruit_loops.compare'), { timeout: 120_000 })
      .toContainEqual(
        expect.objectContaining({
          rules: expect.arrayContaining([
            expect.objectContaining({
              rule_id: '32',
              before: expect.objectContaining({
                statuses: expect.objectContaining({ flagged: 1 }),
              }),
              after: expect.objectContaining({
                statuses: expect.objectContaining({ pass: 1 }),
                measurement_ranges: expect.objectContaining({
                  local_depth_mm: expect.objectContaining({ min: 5, max: 5 }),
                }),
              }),
            }),
          ]),
        })
      )
    await expect(lastReply).toContainText(/3\.33|3\.3/, { timeout: 90_000 })
  }
)

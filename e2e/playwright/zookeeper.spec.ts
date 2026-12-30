import { expect, test } from '@e2e/playwright/zoo-test'
import type {
  MlCopilotClientMessage,
  MlCopilotServerMessage,
} from '@kittycad/lib'
import { decode } from '@msgpack/msgpack'
import { DefaultLayoutPaneID } from '@src/lib/layout/configs/default'
import { createTwoFilesPatch } from 'diff'

// See zookeeper/text_to_cad/zookeeper_magic_bypass.py
const ZK_MOCK_REPLY_MARKER =
  'ZOO_MAGIC_STRING_TRIGGER_MOCK_REPLY_D39D279C6F84FA63AD49364FDEFB4A27D0E15BA7FB0975D4D6E003A8A594E460'
const ZOOKEEPER_TEST_TAGS = ['@desktop', '@web', '@zookeeper']

test.describe('Zookeeper tests', { tag: ZOOKEEPER_TEST_TAGS }, () => {
  test('Happy path: new project, easy prompt, good result', async ({
    page,
    editor,
    homePage,
    scene,
    toolbar,
    copilot,
  }) => {
    let holdResponses = false
    let zookeeperConnectionCount = 0
    let releaseResponses: () => void = () => {
      throw new Error('Zookeeper WebSocket was not intercepted')
    }
    await page.routeWebSocket('**/ws/ml/copilot**', (client) => {
      let interactive = false
      let submittedCode: string | undefined
      const bufferedMessages: Parameters<typeof client.send>[0][] = []
      const server = client.connectToServer()
      client.onMessage((message) => {
        const request = (
          typeof message === 'string' ? JSON.parse(message) : decode(message)
        ) as MlCopilotClientMessage
        if (!interactive && request.type === 'list_modes') {
          interactive = true
          zookeeperConnectionCount += 1
          releaseResponses = () => {
            for (const response of bufferedMessages.splice(0)) {
              client.send(response)
            }
          }
        }
        if (request.type === 'user') {
          // CodeMirror's rendered text can add a newline to the patch base.
          // Use the exact bytes Zookeeper received for this prompt.
          const bytes = request.current_files?.['main.kcl']
          if (!bytes) {
            throw new Error('Expected main.kcl in the prompt')
          }
          submittedCode = new TextDecoder().decode(Uint8Array.from(bytes))
        }
        server.send(message)
      })
      server.onMessage((message) => {
        const response = (
          typeof message === 'string' ? JSON.parse(message) : decode(message)
        ) as MlCopilotServerMessage
        const result = 'tool_output' in response && response.tool_output.result
        if (
          result &&
          result.type === 'edit_kcl_code' &&
          !result.zookeeper_edit_patch
        ) {
          // The backend's magic reply predates patch-listed writes. Give this
          // test response a real modification patch for the existing main.kcl.
          const code = result.outputs?.['main.kcl']
          if (typeof code !== 'string') {
            throw new Error('Canned Zookeeper reply must include main.kcl')
          }
          if (submittedCode === undefined) {
            throw new Error('Received a KCL edit before the prompt')
          }
          result.zookeeper_edit_patch = {
            run_id: '00000000-0000-4000-8000-000000000001',
            changed_files: [
              {
                path: 'main.kcl',
                status: 'modified',
                diff: createTwoFilesPatch(
                  'a/main.kcl',
                  'b/main.kcl',
                  submittedCode,
                  code
                ),
              },
            ],
          }
          message = JSON.stringify(response)
        }
        if (interactive && holdResponses) {
          bufferedMessages.push(message)
          return
        }
        client.send(message)
      })
    })
    await page.reload()
    await page.setBodyDimensions({ width: 1500, height: 1000 })
    await homePage.goToModelingScene()

    await test.step('Submit basic prompt', async () => {
      const prompt = `make a 10x10x10cm cube centered on the origin, name the last variable "cube" [${ZK_MOCK_REPLY_MARKER}]`

      await toolbar.closePane(DefaultLayoutPaneID.Code)
      await toolbar.openPane(DefaultLayoutPaneID.Zookeeper)
      await copilot.setMode('fast')
      await copilot.conversationInput.fill(prompt)
      expect(zookeeperConnectionCount).toBe(1)
      holdResponses = true
      await copilot.submitButton.click()
      await expect(page.getByTestId('ml-request-chat-bubble')).toContainText(
        prompt
      )
      await expect(copilot.placeHolderResponse).toBeVisible()

      await toolbar.closePane(DefaultLayoutPaneID.Zookeeper)
      await expect(copilot.conversationInput).toBeHidden()
      expect(zookeeperConnectionCount).toBe(1)
      holdResponses = false
      releaseResponses()
      await toolbar.openPane(DefaultLayoutPaneID.Code)
      await expect(editor.codeContent).toContainText('sketch', {
        timeout: 30_000,
      })
      await scene.settled()
      expect(zookeeperConnectionCount).toBe(1)

      await toolbar.openPane(DefaultLayoutPaneID.Zookeeper)
      await expect(copilot.conversationInput).toBeVisible()
      await expect(copilot.placeHolderResponse).not.toBeVisible({
        timeout: 30_000,
      })
      expect(zookeeperConnectionCount).toBe(1)
      await expect(page.getByTestId('ml-response-chat-bubble')).toBeVisible()
      await toolbar.closePane(DefaultLayoutPaneID.Zookeeper)

      await toolbar.closePane(DefaultLayoutPaneID.Code)
      await toolbar.openPane(DefaultLayoutPaneID.FeatureTree)
      await scene.settled()
      const extrude = await toolbar.getFeatureTreeOperation('cube', 0)
      await expect(extrude).toBeVisible()
    })
  })
})

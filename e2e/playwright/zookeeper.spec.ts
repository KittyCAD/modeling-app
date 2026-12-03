import { expect, test } from '@e2e/playwright/zoo-test'
import type { MlCopilotServerMessage } from '@kittycad/lib'
import { decode } from '@msgpack/msgpack'
import {
  DefaultLayoutPaneID,
  defaultLayoutConfig,
} from '@src/lib/layout/configs/default'
import { createTwoFilesPatch } from 'diff'

// See zookeeper/text_to_cad/zookeeper_magic_bypass.py
const ZK_MOCK_REPLY_MARKER =
  'ZOO_MAGIC_STRING_TRIGGER_MOCK_REPLY_D39D279C6F84FA63AD49364FDEFB4A27D0E15BA7FB0975D4D6E003A8A594E460'
const ZOOKEEPER_TEST_TAGS = ['@desktop', '@web', '@zookeeper']

test.describe(
  'Zookeeper tests',
  { tag: [...ZOOKEEPER_TEST_TAGS, '@localRenderer'] },
  () => {
    test('A project card sends a prompt and the project drawer switches projects', async ({
      page,
      homePage,
    }) => {
      await page.setBodyDimensions({ width: 1500, height: 1000 })
      await homePage.goToModelingScene('Drawer first project')
      await page.getByTestId('app-logo').click()
      await homePage.goToModelingScene('Drawer second project')
      await page.getByTestId('app-logo').click()
      await homePage.projectsLoaded()
      await page.evaluate((layout) => {
        window.app.layout.set(layout)
        window.app.layout.togglePane('ttc')
      }, defaultLayoutConfig)

      const prompt = `Quick prompt from the first project [${ZK_MOCK_REPLY_MARKER}]`
      await page
        .getByRole('textbox', {
          name: 'Ask Zookeeper about Drawer first project',
        })
        .fill(prompt)
      await page
        .getByRole('button', { name: 'Send prompt to Drawer first project' })
        .click()

      await page.waitForURL('**/file/**')
      await expect(page.getByTestId('ml-request-chat-bubble')).toContainText(
        prompt,
        {
          timeout: 20_000,
        }
      )
      const drawer = page.getByRole('complementary', {
        name: 'Project drawer',
      })
      await expect(
        drawer.getByRole('button', { name: 'Open Drawer first project' })
      ).toHaveAttribute('aria-current', 'true')

      const chat = await page
        .getByTestId('ml-ephant-conversation-input')
        .boundingBox()
      const projects = await drawer.boundingBox()
      expect(chat && projects && projects.x > chat.x).toBe(true)

      await drawer
        .getByRole('button', { name: 'Expand project drawer' })
        .click()
      const second = drawer.getByRole('button', {
        name: 'Open Drawer second project',
      })
      await expect(second).toHaveText('Drawer second project')
      await second.click()
      await expect(second).toHaveAttribute('aria-current', 'true')
      await expect(page.getByTestId('ml-request-chat-bubble')).toHaveCount(0)
    })

    test('Happy path: new project, easy prompt, good result', async ({
      page,
      editor,
      homePage,
      scene,
      toolbar,
      copilot,
    }) => {
      let holdResponses = false
      let originalCode = ''
      let zookeeperConnectionCount = 0
      let releaseResponses: () => void = () => {
        throw new Error('Zookeeper WebSocket was not intercepted')
      }
      await page.routeWebSocket('**/ws/ml/copilot**', (client) => {
        zookeeperConnectionCount += 1
        const bufferedMessages: Parameters<typeof client.send>[0][] = []
        const server = client.connectToServer()
        server.onMessage((message) => {
          const response = (
            typeof message === 'string' ? JSON.parse(message) : decode(message)
          ) as MlCopilotServerMessage
          const result =
            'tool_output' in response && response.tool_output.result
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
            result.zookeeper_edit_patch = {
              run_id: '00000000-0000-4000-8000-000000000001',
              changed_files: [
                {
                  path: 'main.kcl',
                  status: 'modified',
                  diff: createTwoFilesPatch(
                    'a/main.kcl',
                    'b/main.kcl',
                    originalCode,
                    code
                  ),
                },
              ],
            }
            message = JSON.stringify(response)
          }
          if (holdResponses) {
            bufferedMessages.push(message)
            return
          }
          client.send(message)
        })
        releaseResponses = () => {
          for (const message of bufferedMessages.splice(0)) {
            client.send(message)
          }
        }
      })
      await page.reload()
      await page.setBodyDimensions({ width: 1500, height: 1000 })
      await homePage.goToModelingScene()
      await scene.settled()

      await test.step('Submit basic prompt', async () => {
        const prompt = `make a 10x10x10cm cube centered on the origin, name the last variable "cube" [${ZK_MOCK_REPLY_MARKER}]`

        originalCode = await editor.getCurrentCode()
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

        const zookeeperPaneButton = page.getByTestId(
          `${DefaultLayoutPaneID.Zookeeper}-pane-button`
        )
        await toolbar.closePane(DefaultLayoutPaneID.Zookeeper)
        await expect(
          zookeeperPaneButton.locator('svg[aria-label="loading"]')
        ).toBeVisible()
        expect(zookeeperConnectionCount).toBe(1)
        holdResponses = false
        releaseResponses()
        await expect(
          zookeeperPaneButton.locator('svg[aria-label="sparkles"]')
        ).toBeVisible({ timeout: 30_000 })
        expect(zookeeperConnectionCount).toBe(1)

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
    test(
      'Chat history can be cleared',
      { tag: ['@desktop', '@web'] },
      async ({ page, homePage, scene, toolbar, copilot }) => {
        let holdResponses = false
        let zookeeperConnectionCount = 0
        await page.routeWebSocket('**/ws/ml/copilot**', (client) => {
          zookeeperConnectionCount += 1
          const server = client.connectToServer()
          server.onMessage((message) => {
            if (!holdResponses) {
              client.send(message)
            }
          })
        })
        await page.reload()
        await page.setBodyDimensions({ width: 1500, height: 1000 })
        await homePage.goToModelingScene()
        await scene.settled()

        await test.step('Submit placeholder prompt', async () => {
          await toolbar.closePane(DefaultLayoutPaneID.Code)
          await toolbar.openPane(DefaultLayoutPaneID.Zookeeper)
          await copilot.conversationInput.fill(
            `This is a test prompt [${ZK_MOCK_REPLY_MARKER}]`
          )
          holdResponses = true
          await copilot.submitButton.click()
          await expect(copilot.placeHolderResponse).toBeVisible()
        })

        await test.step('Keep the current chat when clearing is dismissed', async () => {
          const originalConnectionCount = zookeeperConnectionCount
          await copilot.clearChatButton.click()
          const confirmationDialog = page.getByRole('dialog', {
            name: 'Start a new chat?',
          })
          await expect(confirmationDialog).toContainText(
            'This will stop the current Zookeeper response and start a new conversation.'
          )
          await page.getByRole('button', { name: 'Keep current chat' }).click()

          await expect(confirmationDialog).not.toBeVisible()
          await expect(page.getByTestId('ml-request-chat-bubble')).toHaveCount(
            1
          )
          await expect(copilot.clearChatButton).toBeVisible()
          await expect(copilot.placeHolderResponse).toBeVisible()
          expect(zookeeperConnectionCount).toBe(originalConnectionCount)
        })

        await test.step('Confirm clearing the chat history', async () => {
          await copilot.clearChatButton.click()
          holdResponses = false
          await page.getByRole('button', { name: 'Start new chat' }).click()
          await expect(copilot.welcomeSection).not.toBeVisible()
          await expect(copilot.welcomeSection).toBeVisible({ timeout: 30_000 })

          await expect(page.getByTestId('ml-request-chat-bubble')).toHaveCount(
            0
          )
          await expect(page.getByTestId('ml-response-chat-bubble')).toHaveCount(
            0
          )
          await expect(copilot.clearChatButton).not.toBeVisible()
        })
      }
    )
  }
)

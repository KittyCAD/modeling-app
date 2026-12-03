import { expect, test } from '@e2e/playwright/zoo-test'
import type { MlCopilotServerMessage } from '@kittycad/lib'
import { decode, encode } from '@msgpack/msgpack'
import {
  DefaultLayoutPaneID,
  defaultLayoutConfig,
} from '@src/lib/layout/configs/default'
import { createTwoFilesPatch } from 'diff'
import { parse as parseUuid } from 'uuid'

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
      await expect(
        drawer.getByRole('heading', { name: 'Drawer second project' })
      ).toBeVisible()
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
      'A new chat keeps the previous conversation in the drawer',
      { tag: ['@desktop', '@web'] },
      async ({ page, homePage, scene, toolbar, copilot }) => {
        const transcripts = new Map<string, string[]>()
        await page.routeWebSocket('**/ws/ml/copilot**', (client) => {
          const url = new URL(client.url())
          const id =
            url.searchParams.get('conversation_id') ?? crypto.randomUUID()
          client.onMessage((message) => {
            const request = (
              typeof message === 'string'
                ? JSON.parse(message)
                : decode(message)
            ) as { type?: string; content?: string }
            if (request.type === 'list_modes') {
              if (url.searchParams.has('conversation_id')) {
                const messages = (transcripts.get(id) ?? []).flatMap(
                  (content) =>
                    [
                      { type: 'user', content },
                      { end_of_stream: { whole_response: 'Done.' } },
                    ].map((entry) =>
                      Array.from(
                        new TextEncoder().encode(JSON.stringify(entry))
                      )
                    )
                )
                client.send(
                  Buffer.from(
                    encode({
                      replay_page: { conversation_id: parseUuid(id), messages },
                    })
                  )
                )
              }
              client.send(
                JSON.stringify({ conversation_id: { conversation_id: id } })
              )
            } else if (request.type === 'user' && request.content) {
              transcripts.set(id, [
                ...(transcripts.get(id) ?? []),
                request.content,
              ])
              client.send(JSON.stringify({ delta: { delta: 'Done.' } }))
              client.send(
                JSON.stringify({ end_of_stream: { whole_response: 'Done.' } })
              )
            } else if (request.type === 'ping') {
              client.send(JSON.stringify({ pong: {} }))
            }
          })
        })
        await page.reload()
        await page.setBodyDimensions({ width: 1500, height: 1000 })
        await homePage.goToModelingScene()
        await scene.settled()
        await page.evaluate((layout) => {
          window.app.layout.set(layout)
        }, defaultLayoutConfig)

        await test.step('Submit placeholder prompt', async () => {
          await toolbar.closePane(DefaultLayoutPaneID.Code)
          await expect(copilot.conversationInput).toBeVisible()
          await copilot.conversationInput.fill(
            `This is a test prompt [${ZK_MOCK_REPLY_MARKER}]`
          )
          await expect(copilot.submitButton).toBeEnabled()
          await copilot.submitButton.click()
          await expect(
            page.getByTestId('ml-response-chat-bubble')
          ).toContainText('Done.', { timeout: 20_000 })
        })

        await test.step('Start a new chat and keep the old one in the drawer', async () => {
          await expect(copilot.clearChatButton).not.toBeVisible()
          const rail = page.getByRole('complementary', {
            name: 'Project drawer',
          })
          await rail
            .getByTestId('zookeeper-active-project')
            .getByRole('button', { name: /^Open / })
            .hover()
          await rail
            .getByTestId('zookeeper-active-project')
            .getByRole('button', { name: /^New conversation in / })
            .click()
          await expect(copilot.welcomeSection).toBeVisible({ timeout: 30_000 })

          await expect(page.getByTestId('ml-request-chat-bubble')).toHaveCount(
            0
          )
          await expect(page.getByTestId('ml-response-chat-bubble')).toHaveCount(
            0
          )
          await expect(copilot.clearChatButton).not.toBeVisible()
          const previousConversation = page
            .getByTestId('zookeeper-conversation-row')
            .filter({ hasText: 'This is a test prompt' })
          await rail
            .getByTestId('zookeeper-active-project')
            .getByRole('button', { name: /^Open / })
            .hover()
          await expect(previousConversation).toBeVisible()

          await previousConversation.click()
          await expect(
            page.getByTestId('ml-request-chat-bubble')
          ).toContainText('This is a test prompt', { timeout: 30_000 })
        })

        await test.step('Reply from the project card without opening the editor', async () => {
          await page.getByTestId('app-logo').click()
          await homePage.projectsLoaded()
          const summary = page
            .getByRole('list', {
              name: 'Recent conversation summaries',
            })
            .filter({ hasText: 'This is a test prompt' })
          await summary.getByTestId('zookeeper-conversation-row').hover()
          await summary
            .getByRole('button', { name: /^Reply to This is a test prompt/ })
            .click()
          const preview = page.getByRole('dialog', {
            name: /^Conversation from /,
          })
          const reply = 'Follow up from Home'
          await preview
            .getByRole('textbox', { name: 'Reply to Zookeeper' })
            .fill(reply)
          await preview
            .getByRole('button', { name: 'Send', exact: true })
            .click()
          await expect
            .poll(() =>
              [...transcripts.values()].some(
                (prompts) =>
                  prompts.some((prompt) =>
                    prompt.includes('This is a test prompt')
                  ) && prompts.includes(reply)
              )
            )
            .toBe(true)
          await expect(homePage.projectCard.first()).toBeVisible()
        })
      }
    )
  }
)

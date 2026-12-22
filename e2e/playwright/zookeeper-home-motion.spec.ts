import { openPane } from '@e2e/playwright/lib/paneSupport'
import { openComposerProjectPicker } from '@e2e/playwright/lib/composerProject'
import { expect, test } from '@e2e/playwright/base-test'
import { setup } from '@e2e/playwright/lib/appSetup'
import { mockCloudStorage } from '@e2e/playwright/lib/cloudStorageFixture'
import { setProjectIdInProjectTomlContents } from '@src/lib/projectTomlMetadata'
import { randomUUID } from 'node:crypto'
import { decode } from '@msgpack/msgpack'
import { isRecord } from '@src/lib/utils'

test(
  'Choosing a project opens an animated conversation and Recent Chats can reopen it',
  { tag: ['@web', '@zookeeper'] },
  async ({ page, context }, info) => {
    await page.setViewportSize({ width: 1500, height: 1240 })
    const { project } = await mockCloudStorage(context)
    const settings = setProjectIdInProjectTomlContents(
      project.files['project.toml'].toString(),
      randomUUID()
    )
    if (settings instanceof Error) throw settings
    project.files['project.toml'] = settings
    const answer = { end_of_stream: { whole_response: 'Checks complete.' } }
    const conversations = new Map<string, number[][]>()
    await page.routeWebSocket('**/ws/ml/copilot**', (socket) => {
      const conversationId =
        new URL(socket.url()).searchParams.get('conversation_id') ??
        randomUUID()
      socket.onMessage((frame) => {
        const message: unknown =
          typeof frame === 'string' ? JSON.parse(frame) : decode(frame)
        if (!isRecord(message)) return
        if (message.type === 'headers') {
          // The conversation ID completes setup with the replay received so far.
          const messages = conversations.get(conversationId)
          if (messages)
            socket.send(
              JSON.stringify({
                replay_page: { conversation_id: conversationId, messages },
              })
            )
          socket.send(
            JSON.stringify({
              conversation_id: { conversation_id: conversationId },
            })
          )
        }
        if (message.type === 'user') {
          // Reopening a recent chat starts a new socket and replays the turn.
          const messages = [
            { type: 'user', content: message.content },
            answer,
          ].map((frame) =>
            Array.from(new TextEncoder().encode(JSON.stringify(frame)))
          )
          conversations.set(conversationId, messages)
          socket.send(JSON.stringify(answer))
        }
      })
    })
    await setup(context, page, info, [], { useDefaultWorkspace: true })
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await page.goto('/home')
    const prompt = page.getByRole('textbox', { name: 'Ask Zookeeper' })
    const welcome = page.getByTestId('ml-ephant-conversation-welcome')
    const chats = page.getByRole('region', { name: 'Chats', exact: true })
    const picker = page.getByRole('group', { name: 'Message destination' })
    const transcript = page.getByTestId('zookeeper-conversation-scroll')
    await openComposerProjectPicker(page)
    await page.getByRole('option', { name: 'Cloud memory model' }).click()
    await expect(
      page.getByRole('region', { name: 'Modeling', exact: true })
    ).toBeVisible()
    await expect(picker).toHaveText(project.title)
    await expect(welcome).toBeVisible()
    await expect(prompt).toHaveAttribute('contenteditable', 'true')
    await prompt.fill('Check the bracket')

    async function observeMove() {
      return page.evaluateHandle(() => {
        const positions: number[] = []
        let threadRises = false
        let welcomeFades = false
        // The short welcome fade can finish between two rendered frames.
        const watch = new MutationObserver(() => {
          const welcome = document.querySelector('[data-zookeeper-welcome]')
          for (const { effect } of welcome?.getAnimations() ?? []) {
            if (!(effect instanceof KeyframeEffect)) continue
            const frames = effect.getKeyframes()
            if (
              frames.length > 1 &&
              frames[0].opacity !== frames.at(-1)?.opacity
            ) {
              welcomeFades = true
              watch.disconnect()
            }
          }
        })
        watch.observe(document.body, { childList: true, subtree: true })
        let frame: number
        function sample() {
          const prompt = document.querySelector('[data-zookeeper-prompt]')
          if (prompt) positions.push(prompt.getBoundingClientRect().top)
          const thread = document.querySelector('[data-zookeeper-thread]')
          if (thread) {
            const style = getComputedStyle(thread)
            if (
              Number(style.opacity) < 1 &&
              new DOMMatrix(style.transform).m42 > 0
            )
              threadRises = true
          }
          frame = requestAnimationFrame(sample)
        }
        sample()
        return async () => {
          const moves =
            document
              .querySelector('[data-zookeeper-column]')
              ?.getAnimations() ?? []
          await Promise.allSettled(moves.map((move) => move.finished))
          await new Promise(requestAnimationFrame)
          cancelAnimationFrame(frame)
          watch.disconnect()
          const start = positions[0]
          const end = positions.at(-1) ?? start
          const intermediate = positions.some(
            (top) =>
              top > Math.min(start, end) + 1 && top < Math.max(start, end) - 1
          )
          return { intermediate, down: end > start, threadRises, welcomeFades }
        }
      })
    }

    const unfolding = {
      intermediate: false,
      down: false,
      threadRises: true,
      welcomeFades: true,
    }
    const send = await observeMove()
    await page.getByRole('button', { name: 'Send', exact: true }).click()
    await expect(transcript).toContainText('Checks complete.')
    expect(await send.evaluate((finish) => finish())).toEqual(unfolding)
    await expect(page).toHaveURL(/workspace=modeling/)
    await page.getByRole('button', { name: 'New Home tab' }).click()
    await expect(page.locator('[data-zookeeper-home="welcome"]')).toBeVisible()
    await expect(picker).toHaveCount(0)
    await expect(transcript).toHaveCount(0)
    await openPane(page, 'recent-chats')
    const grouped = chats.getByRole('button', { name: 'By project' })
    await grouped.click()
    const chat = chats.getByRole('button', { name: /Check the bracket/ })
    await chat.click()
    await expect(transcript).toContainText('Checks complete.')
    await expect(grouped).toHaveAttribute('aria-pressed', 'true')

    await page.emulateMedia({ reducedMotion: 'reduce' })
    const url = page.url()
    await page
      .getByRole('region', { name: 'Zookeeper', exact: true })
      .getByRole('button', { name: 'New chat', exact: true })
      .click()
    await page.getByRole('menuitem', { name: `In ${project.title}` }).click()
    await expect(welcome).toBeVisible()
    await expect(prompt).toBeFocused()
    await expect(picker).toHaveText(project.title)
    await expect(page).toHaveURL(url)
    await openPane(page, 'recent-chats')
    const blank = chats
      .getByRole('list', { name: project.title, exact: true })
      .getByRole('button', { name: /New chat.*Draft/ })
    await expect(blank).toHaveAttribute('aria-current', 'true')
    const instant = await observeMove()
    await chat.click()
    await expect(transcript).toContainText('Checks complete.')
    await expect(blank).toHaveCount(0)
    expect(await instant.evaluate((finish) => finish())).toEqual({
      intermediate: false,
      down: false,
      threadRises: false,
      welcomeFades: false,
    })
  }
)

import { randomUUID } from 'node:crypto'
import { decode } from '@msgpack/msgpack'
import { expect, test } from '@e2e/playwright/base-test'
import { mockClientErrorReports, setup } from '@e2e/playwright/lib/appSetup'
import { installPausedClock } from '@e2e/playwright/lib/appTestUtils'
import { mockCloudStorage } from '@e2e/playwright/lib/cloudStorageFixture'
import { PROJECT_SHELL_FEATURE } from '@src/lib/projectSession/next/feature'
import { isArray, isRecord } from '@src/lib/utils'

test(
  'Home sends the saved model to Zookeeper after a project event without waiting for polling',
  { tag: ['@web', '@zookeeper'] },
  async ({ page, context }, info) => {
    await mockClientErrorReports(context)
    const remote = await mockCloudStorage(context)
    await page.addInitScript(() => {
      const fetch = window.fetch.bind(window)
      window.fetch = async (input, init) => {
        const url = input instanceof Request ? input.url : String(input)
        if (!url.endsWith('/user/events')) return fetch(input, init)
        const stream = new ReadableStream({
          start(controller) {
            const send = (data: string) =>
              controller.enqueue(new TextEncoder().encode(data))
            send('event: ready\ndata: {}\n\n')
            const change = (event: Event) => {
              if (event instanceof CustomEvent)
                send(
                  'event: project_changed\ndata: ' +
                    JSON.stringify(event.detail) +
                    '\n\n'
                )
            }
            window.addEventListener('test-project-change', change, {
              signal: init?.signal ?? undefined,
            })
          },
        })
        return new Response(stream, {
          headers: { 'Content-Type': 'text/event-stream' },
        })
      }
    })
    const sent: string[] = []
    await page.routeWebSocket('**/ws/ml/copilot**', (socket) => {
      socket.onMessage((frame) => {
        const message: unknown =
          typeof frame === 'string' ? JSON.parse(frame) : decode(frame)
        if (!isRecord(message)) return
        if (message.type === 'headers')
          socket.send(
            JSON.stringify({
              conversation_id: { conversation_id: randomUUID() },
            })
          )
        if (message.type !== 'user' || !isRecord(message.current_files)) return
        const bytes = message.current_files['main.kcl']
        if (
          bytes instanceof Uint8Array ||
          (isArray(bytes) && bytes.every((byte) => typeof byte === 'number'))
        )
          sent.push(Buffer.from(bytes).toString('utf8'))
        socket.send(
          JSON.stringify({ end_of_stream: { whole_response: 'Done' } })
        )
      })
    })
    await setup(context, page, info, [PROJECT_SHELL_FEATURE])
    await page.goto('/home')
    const prompt = page.getByRole('textbox', { name: 'Ask Zookeeper' })
    const send = page.getByRole('button', { name: 'Send', exact: true })
    await prompt.fill('What is in this project?')
    await send.click()
    const title = page.getByTestId('cmd-bar-arg-value')
    await title.fill('Mug')
    await title.press('Enter')
    await expect.poll(() => sent.length).toBe(1)
    await expect(
      page.getByTestId('zookeeper-conversation-scroll')
    ).toContainText('Done')
    await installPausedClock(page)
    const project = remote.creates[0]
    const uploads = remote.uploads.length
    const compact = '@settings(kclVersion = 3.0)\nwidth = 124\n'
    project.files['main.kcl'] = compact
    project.revision = String(Number(project.revision) + 1)
    await page.evaluate((id) => {
      window.dispatchEvent(
        new CustomEvent('test-project-change', {
          detail: {
            type: 'project_changed',
            project_id: id,
            revision: 'an older notification',
          },
        })
      )
    }, project.id)
    await page.clock.runFor(5)
    await expect
      .poll(() => remote.downloadRequests.at(-1)?.revision)
      .toBe(project.revision)
    await page.clock.resume()
    await prompt.fill('How wide is it now?')
    await send.click()
    await expect.poll(() => sent[1]).toBe(compact)
    expect(remote.uploads).toHaveLength(uploads)
  }
)

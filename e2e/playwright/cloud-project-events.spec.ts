import { randomUUID } from 'node:crypto'
import { decode } from '@msgpack/msgpack'
import { expect, test } from '@e2e/playwright/base-test'
import { mockClientErrorReports, setup } from '@e2e/playwright/lib/appSetup'
import { installPausedClock } from '@e2e/playwright/lib/appTestUtils'
import {
  mockCloudStorage,
  mockProjectEvents,
} from '@e2e/playwright/lib/cloudStorageFixture'
import { isRecord } from '@src/lib/utils'

for (const cloudSave of [false, true]) {
  test(
    cloudSave
      ? 'Home sends the latest cloud revision to Zookeeper after a project event'
      : 'Home sends the saved model to Zookeeper after a project event without waiting for polling',
    { tag: ['@web', '@zookeeper'] },
    async ({ page, context }, info) => {
      await mockClientErrorReports(context)
      const remote = await mockCloudStorage(context)
      const notifyChange = await mockProjectEvents(page)
      const sent: Record<string, unknown>[] = []
      await page.routeWebSocket('**/ws/ml/copilot**', (socket) => {
        socket.onMessage((frame) => {
          const message: unknown =
            typeof frame === 'string' ? JSON.parse(frame) : decode(frame)
          if (!isRecord(message)) return
          if (message.type === 'headers')
            socket.send(
              JSON.stringify({
                conversation_id: {
                  conversation_id: randomUUID(),
                  cloud_project_save: cloudSave,
                },
              })
            )
          if (message.type !== 'user') return
          sent.push(message)
          socket.send(
            JSON.stringify({ end_of_stream: { whole_response: 'Done' } })
          )
        })
      })
      await setup(context, page, info, [])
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
      if (cloudSave) {
        expect(sent[0].cloud_project).toEqual({
          project_id: `cloud:${project.id}`,
          expected_revision: expect.any(String),
        })
        expect(sent[0]).not.toHaveProperty('current_files')
      }
      const uploads = remote.uploads.length
      const compact = '@settings(kclVersion = 3.0)\nwidth = 124\n'
      project.files['main.kcl'] = compact
      project.revision = String(Number(project.revision) + 1)
      await notifyChange(project.id)
      await page.clock.runFor(5)
      await expect
        .poll(() => remote.downloadRequests.at(-1)?.revision)
        .toBe(project.revision)
      await page.clock.resume()
      await prompt.fill('How wide is it now?')
      await send.click()
      await expect.poll(() => sent.length).toBe(2)
      if (cloudSave) {
        expect(sent[1].cloud_project).toEqual({
          project_id: `cloud:${project.id}`,
          expected_revision: project.revision,
        })
        expect(sent[1]).not.toHaveProperty('current_files')
      } else {
        expect(sent[1].current_files).toMatchObject({
          'main.kcl': Array.from(new TextEncoder().encode(compact)),
        })
      }
      expect(remote.uploads).toHaveLength(uploads)
    }
  )
}

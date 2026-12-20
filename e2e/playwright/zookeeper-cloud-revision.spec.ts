import { randomUUID } from 'node:crypto'
import { decode } from '@msgpack/msgpack'
import { expect, test } from '@e2e/playwright/base-test'
import {
  mockClientErrorReports,
  setup,
  waitForAppLoad,
} from '@e2e/playwright/lib/appSetup'
import {
  mockCloudStorage,
  uploadedProject,
} from '@e2e/playwright/lib/cloudStorageFixture'
import {
  setProjectDefaultFileInProjectTomlContents,
  setProjectIdInProjectTomlContents,
} from '@src/lib/projectTomlMetadata'
import { isRecord } from '@src/lib/utils'

for (const destination of ['new', 'existing']) {
  test(
    `Home starts a chat at the saved cloud revision (${destination} project)`,
    { tag: ['@web', '@browsers', '@zookeeper'] },
    async ({ page, context }, info) => {
      await mockClientErrorReports(context)
      const remote = await mockCloudStorage(context)
      const settings = setProjectIdInProjectTomlContents(
        String(remote.project.files['project.toml']),
        randomUUID()
      )
      if (settings instanceof Error) throw settings
      // Keep this fixture independent of a live modeling connection.
      remote.project.files['project.toml'] =
        setProjectDefaultFileInProjectTomlContents(settings, 'parts/note.md')
      for (const url of [
        '**/ml/conversations?**',
        '**/user/project-libraries**',
      ])
        await context.route(url, (route) =>
          route.fulfill({ json: { items: [], next_page: null } })
        )
      await context.route('**/user/org', (route) =>
        route.fulfill({ status: 404, json: { message: 'No organization' } })
      )
      await context.route('**/user/payment/balance?**', (route) =>
        route.fulfill({
          json: {
            monthly_api_credits_remaining_monetary_value: 100,
            stable_api_credits_remaining_monetary_value: 0,
            total_due: 0,
          },
        })
      )
      await context.route('**/user/payment/subscriptions', (route) =>
        route.fulfill({
          json: {
            modeling_app: {
              name: 'plus',
              price: { type: 'flat', price: 20, interval: 'month' },
            },
          },
        })
      )
      const conversationId = randomUUID()
      const sent: Record<string, unknown>[] = []
      const save = Promise.withResolvers<undefined>()
      let saving = false
      await context.route('**/user/projects/*', async (route) => {
        if (route.request().method() === 'PUT') {
          const upload = await uploadedProject(route)
          if (String(upload.files['project.toml']).includes(conversationId)) {
            saving = true
            await save.promise
          }
        }
        await route.fallback()
      })
      await page.routeWebSocket('**/ws/ml/copilot**', (socket) => {
        socket.onMessage((frame) => {
          const message: unknown =
            typeof frame === 'string' ? JSON.parse(frame) : decode(frame)
          if (!isRecord(message)) return
          if (message.type === 'headers') {
            socket.send(
              JSON.stringify({
                conversation_id: {
                  conversation_id: conversationId,
                  cloud_project_save: true,
                },
              })
            )
          }
          if (message.type !== 'user') return
          sent.push(message)
          socket.send(
            JSON.stringify({ end_of_stream: { whole_response: 'Done' } })
          )
        })
      })
      await setup(context, page, info, [], { useDefaultWorkspace: true })
      await page.goto('/home')
      await waitForAppLoad(page)
      const picker = page.getByRole('combobox', {
        name: 'Project',
        exact: true,
      })
      if (destination === 'existing') {
        await picker.click()
        await page.getByRole('option', { name: remote.project.title }).click()
      }
      // The socket can connect while Home still shows the previous draft.
      await expect(picker).toHaveValue(
        destination === 'existing' ? remote.project.title : 'New project'
      )
      await page
        .getByRole('textbox', { name: 'Ask Zookeeper' })
        .fill('Explain this model')
      await page.getByRole('button', { name: 'Send', exact: true }).click()
      if (destination === 'new') {
        const title = page.getByTestId('cmd-bar-arg-value')
        await title.fill('New cloud project')
        await title.press('Enter')
      }
      try {
        await expect.poll(() => saving).toBe(true)
        expect(sent).toEqual([])
      } finally {
        save.resolve(undefined)
      }
      await expect.poll(() => sent.length).toBe(1)
      const project = destination === 'new' ? remote.creates[0] : remote.project
      await expect
        .poll(() => String(project.files['project.toml']))
        .toContain(conversationId)
      expect(sent[0].cloud_project).toEqual({
        project_id: `cloud:${project.id}`,
        expected_revision: project.revision,
      })
      expect(sent[0]).not.toHaveProperty('current_files')
      await expect(
        page.getByTestId('zookeeper-conversation-scroll')
      ).toContainText('Done')
    }
  )
}

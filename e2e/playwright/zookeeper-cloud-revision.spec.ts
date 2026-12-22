import { openComposerProjectPicker } from '@e2e/playwright/lib/composerProject'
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
      let nameProject: (() => void) | undefined
      let namingStatus: unknown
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
          if (message.type === 'user') {
            sent.push(message)
            if (destination === 'new') {
              nameProject = () =>
                socket.send(
                  JSON.stringify({
                    client_command_request: {
                      command_id: 'project.describe',
                      arguments: { title: 'Design files' },
                      request_id: randomUUID(),
                      catalog_revision: 1,
                    },
                  })
                )
              return
            }
          } else if (message.type === 'client_command_response') {
            namingStatus = message.status
          } else return
          socket.send(
            JSON.stringify({ end_of_stream: { whole_response: 'Done' } })
          )
        })
      })
      await setup(context, page, info, [], { useDefaultWorkspace: true })
      await page.goto('/home')
      await waitForAppLoad(page)
      if (destination === 'existing') {
        await openComposerProjectPicker(page)
        await page.getByRole('option', { name: remote.project.title }).click()
        await expect(
          page.getByRole('group', { name: 'Message destination' })
        ).toHaveText(remote.project.title)
      }
      await page
        .getByRole('textbox', { name: 'Ask Zookeeper' })
        .fill('Explain this model')
      await page.getByRole('button', { name: 'Send', exact: true }).click()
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
      if (destination === 'new') {
        nameProject?.()
        await expect.poll(() => namingStatus).toBe('succeeded')
        await expect(
          page
            .getByRole('navigation', { name: 'Workspace tabs' })
            .getByRole('link', { name: 'Design files', exact: true })
        ).toBeVisible()
      }
      await expect(
        page.getByTestId('zookeeper-conversation-scroll')
      ).toContainText('Done')
    }
  )
}

import { expect, test } from '@e2e/playwright/zoo-test'
import { decode } from '@msgpack/msgpack'
import type { WebSocketRoute } from '@playwright/test'

const ready = expect.configure({ timeout: 60_000 })
const stepFile = 'instructions/steps/01.js'
const entryFile = 'instructions/assembly.js'
const guide = {
  title: 'Engine guide',
  steps: [
    {
      title: 'Seat the bearing',
      text: 'Slide the bearing into the crankcase.',
      scene: {
        parts: [
          'crankcase.kcl',
          { part: 'main-bearing.kcl', from: [0, -28, 0] },
        ],
      },
    },
  ],
}

test.use({ userFeatures: [] })
test(
  'generates, opens and updates a project assembly guide',
  { tag: ['@web', '@browsers', '@zookeeper', '@localRenderer'] },
  async ({ page }) => {
    test.setTimeout(150_000)
    const prompts: string[] = []
    let connection: WebSocketRoute | undefined
    await page.routeWebSocket('**/ws/ml/copilot**', (socket) => {
      socket.onMessage((message) => {
        const request =
          typeof message === 'string' ? JSON.parse(message) : decode(message)
        if (request.type === 'list_modes') {
          connection = socket
          socket.send(
            JSON.stringify({
              conversation_id: {
                conversation_id: '12902000-0000-4000-8000-000000000093',
              },
            })
          )
        } else if (request.type === 'ping')
          socket.send(JSON.stringify({ pong: {} }))
        else if (request.type === 'user') prompts.push(request.content)
      })
    })
    await page.goto(
      '/e2e/fixtures/assembly-instructions/index.html?guide=engine&ui=page'
    )
    const toggle = page.getByRole('switch', {
      name: 'Assembly Guide',
      exact: true,
    })
    await ready(toggle).toBeVisible()
    await toggle.click()
    const pane = page.getByRole('region', {
      name: 'Assembly Guide',
      exact: true,
    })
    const generate = pane.getByRole('button', {
      name: 'Generate Assembly Guide',
      exact: true,
    })
    await ready(generate).toBeEnabled()
    await expect(generate).toHaveAccessibleDescription(
      /how the parts fit together/
    )
    await generate.focus()
    await expect(generate).toBeFocused()
    await generate.press('Enter')
    await ready.poll(() => prompts).toHaveLength(1)
    expect(prompts[0]).toContain(entryFile)
    expect(prompts[0]).toContain('instructions/steps/')
    expect(prompts[0]).toContain('guide for "engine.kcl"')
    expect(prompts[0]).toContain('"id":"main-bearing.kcl"')
    await expect(
      page.getByRole('switch', { name: 'Zookeeper', exact: true })
    ).toBeChecked()
    await toggle.click()
    const code = page.getByRole('switch', { name: 'Code Editor', exact: true })
    if (await code.isChecked()) await code.click()
    const promptSummary = page.getByText(
      'Generate assembly guide for engine.kcl',
      { exact: true }
    )
    await ready(promptSummary).toBeVisible()
    await promptSummary.click()
    await expect(page.locator('details[open] pre')).toContainText(
      'Installed occurrences'
    )
    await promptSummary.click()
    const patch = (outputs: Record<string, string>, previous?: string) => {
      connection!.send(
        JSON.stringify({
          tool_output: {
            result: {
              type: 'edit_kcl_code',
              status_code: 200,
              outputs,
              zookeeper_edit_patch: {
                run_id: crypto.randomUUID(),
                changed_files: Object.entries(outputs).map(
                  ([path, contents]) => ({
                    path,
                    contents,
                    status: previous ? 'modified' : 'created',
                    previous_contents: previous,
                  })
                ),
              },
            },
          },
        })
      )
    }
    connection!.send(
      JSON.stringify({
        end_of_stream: { whole_response: JSON.stringify(guide) },
      })
    )
    await ready
      .poll(() =>
        page.evaluate(
          (relative) =>
            window.app.fileOperations.exists(
              window.fsZds.join(window.app.project!.path, relative)
            ),
          entryFile
        )
      )
      .toBe(true)
    const replySummary = page.getByText('Assembly guide · 1 step', {
      exact: true,
    })
    await ready(replySummary).toBeVisible()
    await replySummary.click()
    await expect(page.locator('details[open] pre')).toContainText(
      'Slide the bearing into the crankcase.'
    )
    await replySummary.click()
    await toggle.click()
    await ready(
      pane.getByRole('heading', { name: 'Engine guide' })
    ).toBeVisible()
    await expect(pane.getByRole('combobox')).toHaveCount(0)
    const figure = pane.locator('figure')
    await figure.getByRole('button', { name: 'Play', exact: true }).click()
    await ready(figure.getByRole('slider', { name: 'Insertion' })).toHaveValue(
      '100'
    )
    const stepSource = await page.evaluate(
      async (relative) =>
        new TextDecoder().decode(
          await window.app.fileOperations.readFile(
            window.fsZds.join(window.app.project!.path, relative)
          )
        ),
      stepFile
    )
    patch(
      {
        [stepFile]: stepSource.replace(
          'Slide the bearing into the crankcase.',
          'Press the bearing home.'
        ),
      },
      stepSource
    )
    await ready(
      pane.getByText('Press the bearing home.', { exact: true })
    ).toBeVisible()
    await page.reload()
    await ready(toggle).toBeVisible()
    if ((await toggle.getAttribute('aria-checked')) !== 'true')
      await toggle.click()
    await ready(
      pane.getByText('Press the bearing home.', { exact: true })
    ).toBeVisible()
    expect(prompts).toHaveLength(1)
  }
)

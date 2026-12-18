import { doAndWaitForImageDiff } from '@e2e/playwright/lib/imageAssertions'
import { expect, test } from '@e2e/playwright/zoo-test'
import { decode } from '@msgpack/msgpack'
import type { Page, WebSocketRoute } from '@playwright/test'
import type * as Workspaces from '@src/lib/workspaces/registry/contract'
import type * as LayoutEdits from '@src/lib/workspaces/layoutEdits'

const ready = expect.configure({ timeout: 60_000 })
const stepFile = 'instructions/steps/seat-bearing.md'
const entryFile = 'instructions/guide.md'
const index =
  '# Engine guide\n\n[Assembly](../engine.kcl)\n\n1. [Fit the bearing](steps/seat-bearing.md)'
const step = [
  '## Seat the bearing',
  'Slide the **bearing** into the crankcase.',
  '```zoo-scene\n' +
    JSON.stringify({
      parts: ['crankcase.kcl', { part: 'main-bearing.kcl', from: [0, -28, 0] }],
      section: { normal: [1, 0, 0], offset: 0, parts: ['crankcase.kcl'] },
    }) +
    '\n```',
].join('\n\n')

function sendEdits(
  socket: WebSocketRoute,
  outputs: Record<string, string>,
  previous?: string
) {
  socket.send(
    JSON.stringify({
      tool_output: {
        result: {
          type: 'edit_kcl_code',
          status_code: 200,
          outputs,
          zookeeper_edit_patch: {
            run_id: crypto.randomUUID(),
            changed_files: Object.entries(outputs).map(([path, contents]) => ({
              path,
              contents,
              status: previous ? 'modified' : 'created',
              previous_contents: previous,
            })),
          },
        },
      },
    })
  )
}

test.use({ userFeatures: [] })
test(
  'generates, opens and updates a project assembly guide',
  { tag: ['@web', '@browsers', '@zookeeper', '@localRenderer'] },
  async ({ page }) => {
    test.setTimeout(150_000)
    const prompts: string[] = []
    const briefs: string[] = []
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
        else if (request.type === 'user') {
          prompts.push(request.content)
          for (const file of request.additional_files ?? [])
            briefs.push(new TextDecoder().decode(new Uint8Array(file.data)))
        }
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
    await expect(
      pane.getByRole('heading', { name: 'See how your assembly fits together' })
    ).toBeVisible()
    await expect(generate).toHaveAccessibleDescription(
      /which part goes in next/
    )
    await generate.focus()
    await expect(generate).toBeFocused()
    await generate.press('Enter')
    await ready.poll(() => prompts).toHaveLength(1)
    expect(prompts[0]).toBe(
      'Generate an assembly guide for engine.kcl using the attached brief. Save it in instructions/guide.md.'
    )
    expect(briefs[0]).toContain('instructions/steps/')
    expect(briefs[0]).toContain('"id":"main-bearing.kcl"')
    await expect(
      page.getByRole('switch', { name: 'Zookeeper', exact: true })
    ).toBeChecked()
    await toggle.click()
    const code = page.getByRole('switch', { name: 'Code Editor', exact: true })
    if (await code.isChecked()) await code.click()
    await ready(page.getByText(prompts[0], { exact: true })).toBeVisible()
    const attachment = page
      .getByTestId('ml-request-chat-bubble-attachments')
      .getByRole('button')
    await attachment.first().click()
    await expect(page.getByRole('dialog')).toContainText(
      'Installed occurrences'
    )
    await page
      .getByRole('dialog')
      .getByRole('button', { name: /close/i })
      .click()
    sendEdits(connection!, { [stepFile]: step, [entryFile]: index })
    connection!.send(
      JSON.stringify({ delta: { delta: 'Created the engine guide.' } })
    )
    connection!.send(
      JSON.stringify({
        end_of_stream: { whole_response: 'Created the engine guide.' },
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
    await ready(
      page.getByText('Created the engine guide.', { exact: true })
    ).toBeVisible()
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
    await expect(
      figure.getByRole('slider', { name: 'Section plane offset' })
    ).toBeVisible()
    await expect(pane.locator('strong')).toHaveText('bearing')
    const stepSource = await page.evaluate(
      async (relative) =>
        new TextDecoder().decode(
          await window.app.fileOperations.readFile(
            window.fsZds.join(window.app.project!.path, relative)
          )
        ),
      stepFile
    )
    sendEdits(
      connection!,
      {
        [stepFile]: stepSource.replace(
          'Slide the **bearing** into the crankcase.',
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

test(
  'keeps Generate in view when the guide shares a short column with other panes',
  { tag: ['@web', '@browsers'] },
  async ({ page }) => {
    await page.setViewportSize({ width: 820, height: 470 })
    await page.goto(
      '/e2e/fixtures/assembly-instructions/index.html?guide=engine&ui=page'
    )
    for (const name of [
      'Code Editor',
      'Project Files',
      'Variables',
      'Assembly Guide',
    ]) {
      const toggle = page.getByRole('switch', { name, exact: true })
      if (!(await toggle.isChecked())) await toggle.click()
    }
    const pane = page.getByRole('region', {
      name: 'Assembly Guide',
      exact: true,
    })
    const generate = pane.getByRole('button', {
      name: 'Generate Assembly Guide',
      exact: true,
    })
    await expect(generate).toBeInViewport({ ratio: 1 })
    await expect(pane.locator('img')).toBeHidden()
    await expect(generate).toHaveAccessibleDescription(
      /which part goes in next/
    )
  }
)

test(
  'scrolls past inline models with the wheel and orbits them by dragging',
  { tag: ['@web', '@browsers', '@localRenderer'] },
  async ({ page }) => {
    await page.goto(
      '/e2e/fixtures/assembly-instructions/index.html?guide=engine-generated&ui=page'
    )
    await page
      .getByRole('switch', { name: 'Assembly Guide', exact: true })
      .click()
    const pane = page.getByRole('region', {
      name: 'Assembly Guide',
      exact: true,
    })
    const stage = pane.getByRole('img', { name: /^3D assembly of/ }).first()
    await stage.scrollIntoViewIfNeeded()
    const canvas = stage.locator('canvas')
    await ready(canvas).toHaveAttribute('data-engine', /webgpu/)
    await ready(stage).toHaveCSS('opacity', '1')
    expect(
      await doAndWaitForImageDiff(canvas, () =>
        canvas.dragTo(canvas, {
          sourcePosition: { x: 40, y: 70 },
          targetPosition: { x: 110, y: 85 },
        })
      )
    ).toBe(true)
    await canvas.hover()
    const pageTop = () =>
      pane
        .locator('article')
        .evaluate((article) => article.getBoundingClientRect().top)
    const before = await pageTop()
    await page.mouse.wheel(0, 140)
    await expect.poll(pageTop).toBeLessThan(before)
  }
)

test.describe('Workspace Assembly Guide Area', () => {
  test.use({ userFeatures: ['zds_project_shell_refactor'] })

  async function openGuideArea(page: Page, generated: boolean) {
    await page.goto(
      '/e2e/fixtures/assembly-instructions/index.html?guide=' +
        (generated ? 'engine-generated' : 'engine')
    )
    await page.waitForURL(/\/local\//)
    const url = new URL(page.url())
    url.search = generated
      ? '?workspace=project'
      : '?file=engine.kcl&workspace=manufacture-kcl'
    await page.goto(url.href)
    const guide = page.getByRole('region', {
      name: 'Assembly Guide',
      exact: true,
    })
    const areaPicker = (name: string) =>
      page
        .getByRole('region', { name, exact: true })
        .getByRole('combobox', { name: 'Area type' })
    if (!generated) {
      for (const name of [
        'Projects',
        'Project Files',
        'Modeling',
        'Manufacturing',
        'New Manufacturing Job',
      ]) {
        await ready(areaPicker(name)).toBeVisible()
      }
      await ready(
        page.getByRole('button', { name: 'Expand Zookeeper', exact: true })
      ).toBeVisible()
    }
    const picker = areaPicker(generated ? 'Project Files' : 'Projects')
    await ready(picker).toBeVisible()
    await picker.focus()
    await picker.press('ArrowDown')
    await expect(page.getByRole('listbox')).toBeVisible()
    await expect(
      page.getByRole('option', { name: /^Assembly (Guide|Instructions)/ })
    ).toHaveCount(0)
    await picker.press('Escape')

    // Exercise an existing guide placement without relying on a picker entry.
    await picker.evaluate(
      async (element, { registryModule, editsModule }) => {
        const { workspaceTabsService }: typeof Workspaces = await import(
          registryModule
        )
        const { changeType }: typeof LayoutEdits = await import(editsModule)
        const arrangement = window.app.registry
          .required(workspaceTabsService)
          .library.active.peek()
        const id = element
          .closest('[data-area-id]')
          ?.getAttribute('data-area-id')
        if (!arrangement || !id) throw new Error('Missing workspace placement')
        arrangement.set(
          changeType(arrangement.get(), id, {
            areaId: 'assembly-guide',
            scope: 'project',
          })
        )
      },
      {
        registryModule: '/src/lib/workspaces/registry/contract.ts',
        editsModule: '/src/lib/workspaces/layoutEdits.ts',
      }
    )

    return guide
  }

  test(
    'plays and sections an existing project guide without opening a file',
    { tag: ['@web', '@browsers', '@localRenderer'] },
    async ({ page }) => {
      const guide = await openGuideArea(page, true)
      await ready(
        guide.getByRole('heading', {
          name: 'Open-frame teaching engine assembly',
        })
      ).toBeVisible()
      const first = guide.locator('figure').first()
      await first.scrollIntoViewIfNeeded()
      await ready(first.locator('canvas')).toHaveAttribute(
        'data-engine',
        /webgpu/
      )
      await first.getByRole('button', { name: 'Play', exact: true }).click()
      await ready(first.getByRole('slider', { name: 'Insertion' })).toHaveValue(
        '100'
      )
      const last = guide.locator('figure').last()
      const offset = last.getByRole('slider', { name: 'Section plane offset' })
      // A short pane can show the controls while the lazy 3D view is offscreen.
      const stage = last.getByRole('img')
      await stage.scrollIntoViewIfNeeded()
      await ready(stage.locator('canvas')).toHaveAttribute(
        'data-engine',
        /webgpu/
      )
      await ready(stage).toHaveCSS('opacity', '1')
      expect(
        await doAndWaitForImageDiff(last.locator('canvas'), () =>
          offset.press('End')
        )
      ).toBe(true)
      const type = guide.getByRole('combobox', { name: 'Area type' })
      await type.focus()
      await type.press('Shift+F10')
      await page.getByRole('menuitem', { name: 'Duplicate to right' }).click()
      await expect(guide).toHaveCount(2)
      const insertion = (i: number) =>
        guide.nth(i).getByRole('slider', { name: 'Insertion' }).first()
      await ready(insertion(1)).toHaveValue('25')
      await expect(insertion(0)).toHaveValue('100')
      await guide.nth(1).getByRole('button', { name: 'New guide' }).click()
      await expect(guide.nth(1)).toContainText('Open a KCL assembly')
      await expect(insertion(0)).toHaveValue('100')
    }
  )

  test(
    'generates in Manufacture from the active KCL assembly and displays the saved project steps',
    { tag: ['@web', '@browsers', '@zookeeper', '@localRenderer'] },
    async ({ page }) => {
      let connection: WebSocketRoute | undefined
      const requests: { prompt: string; brief: string }[] = []
      await page.routeWebSocket('**/ws/ml/copilot**', (socket) => {
        socket.onMessage((message) => {
          const input =
            typeof message === 'string' ? JSON.parse(message) : decode(message)
          if (input.type === 'list_modes')
            socket.send(
              JSON.stringify({
                conversation_id: {
                  conversation_id: '12902000-0000-4000-8000-000000000093',
                },
              })
            )
          else if (input.type === 'ping')
            socket.send(JSON.stringify({ pong: {} }))
          else if (input.type === 'user') {
            connection = socket
            requests.push({
              prompt: input.content,
              brief: new TextDecoder().decode(
                new Uint8Array(input.additional_files[0].data)
              ),
            })
          }
        })
      })
      const guide = await openGuideArea(page, false)
      const generate = guide.getByRole('button', {
        name: 'Generate guide',
        exact: true,
      })
      const details = guide.getByRole('textbox', {
        name: 'Assembly guide details',
      })
      const sample = 'Show the assembly order and how each part fits.'
      await ready(generate).toBeEnabled()
      await expect(details).toHaveAttribute('placeholder', sample)
      await expect(details).toHaveValue('')
      await generate.click()
      await ready.poll(() => requests).toHaveLength(1)
      expect(requests[0].prompt).toContain('engine.kcl')
      expect(requests[0].prompt).toContain(sample)
      await expect(
        guide.getByText('Sent to Zookeeper', { exact: true })
      ).toBeVisible()
      expect(requests[0].brief).toContain('instructions/steps/')
      expect(requests[0].brief).toContain('"id":"main-bearing.kcl"')
      sendEdits(connection!, { [stepFile]: step, [entryFile]: index })
      connection!.send(
        JSON.stringify({
          end_of_stream: { whole_response: 'Created the engine guide.' },
        })
      )
      await ready(
        guide.getByRole('heading', { name: 'Engine guide' })
      ).toBeVisible()
      await ready(guide.locator('figure canvas')).toHaveAttribute(
        'data-engine',
        /webgpu/
      )

      const add = guide.getByRole('button', { name: 'New guide' })
      const picker = guide.getByRole('combobox', {
        name: 'Saved assembly guides',
      })
      await add.click()
      const request = 'Show a section cut through the bearing.'
      await details.fill(request)
      await ready(generate).toBeEnabled()
      await generate.click()
      await ready.poll(() => requests).toHaveLength(2)
      expect(requests[1].prompt).toContain(request)
      expect(requests[1].prompt).not.toContain(sample)
      expect(requests[1].prompt).toContain('instructions/guide-2/guide.md')
      expect(requests[1].brief).toContain('instructions/guide-2/steps/')
      expect(requests[1].brief).toContain('../../engine.kcl')
      expect(requests[1].brief).toContain('"id":"main-bearing.kcl"')
      sendEdits(connection!, {
        'instructions/guide-2/steps/seat-bearing.md': step,
        'instructions/guide-2/guide.md': index
          .replace('Engine guide', 'Bearing guide')
          .replace('../engine.kcl', '../../engine.kcl'),
      })
      connection!.send(
        JSON.stringify({
          end_of_stream: { whole_response: 'Created the bearing guide.' },
        })
      )
      await ready(
        guide.getByRole('heading', { name: 'Bearing guide' })
      ).toBeVisible()
      await ready(guide.locator('figure canvas')).toHaveAttribute(
        'data-engine',
        /webgpu/
      )
      await expect(picker.locator('option[value="1"]')).toHaveText(
        'Guide 1 · Engine guide · 1 step'
      )
      await picker.selectOption({ value: '1' })
      await ready(
        guide.getByRole('heading', { name: 'Engine guide' })
      ).toBeVisible()
      await add.click()
      await expect(details).toHaveValue('')
      await details.fill('Keep this draft')
      await expect(picker.locator('option[value="2"]')).toHaveText(
        'Guide 2 · Bearing guide · 1 step'
      )
      await picker.selectOption({ value: '2' })
      await ready(
        guide.getByRole('heading', { name: 'Bearing guide' })
      ).toBeVisible()
      await add.click()
      await expect(details).toHaveValue('Keep this draft')
      expect(requests).toHaveLength(2)
    }
  )
})

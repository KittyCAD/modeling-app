import { expect, test } from '@e2e/playwright/base-test'
import {
  PLAYWRIGHT_STORAGE_SCOPE_KEY,
  PLAYWRIGHT_TEST_SCOPE_KEY,
  setup,
} from '@e2e/playwright/lib/appSetup'
import { mockCloudStorage } from '@e2e/playwright/lib/cloudStorageFixture'
import { PROJECT_SHELL_FEATURE } from '@src/lib/projectSession/next/feature'
import { isArray, isRecord } from '@src/lib/utils'
import { decode } from '@msgpack/msgpack'
import type {
  BrowserContext,
  Page,
  TestInfo,
  WebSocketRoute,
} from '@playwright/test'
import { randomUUID } from 'node:crypto'

async function mockApplicationChat(page: Page) {
  const prompts: string[] = []
  let catalog: unknown
  const attachments: Map<string, string>[] = []
  const replies = new Map<string, Record<string, unknown>>()
  let peer: WebSocketRoute | undefined
  await page.routeWebSocket('**/ws/ml/copilot**', (socket) => {
    socket.onMessage((frame) => {
      const message: unknown =
        typeof frame === 'string' ? JSON.parse(frame) : decode(frame)
      if (!isRecord(message)) return
      if (message.type === 'update_client_command_schema')
        catalog = message.commands
      if (message.type === 'headers')
        socket.send(
          JSON.stringify({
            conversation_id: { conversation_id: randomUUID() },
          })
        )
      if (message.type === 'user' && typeof message.content === 'string') {
        peer = socket
        const files = new Map<string, string>()
        for (const file of isArray(message.additional_files)
          ? message.additional_files
          : []) {
          if (
            !isRecord(file) ||
            typeof file.name !== 'string' ||
            !isArray(file.data) ||
            !file.data.every((byte) => typeof byte === 'number')
          )
            throw new Error('Invalid attachment')
          if (file.name === 'SKETCH_ACTIVITY.json') {
            expect(file.metadata).toMatchObject({ zds_event: 'sketch' })
            expect(file.mimetype).toBe('application/json')
          } else {
            expect(file.metadata).toMatchObject({
              zds_instruction: file.name,
              zds_scope: 'session',
            })
            expect(file.mimetype).toBe('text/markdown')
          }
          files.set(file.name, Buffer.from(file.data).toString('utf8'))
        }
        attachments.push(files)
        prompts.push(message.content)
      }
      if (
        message.type === 'client_command_response' &&
        typeof message.request_id === 'string'
      )
        replies.set(message.request_id, message)
    })
  })
  async function command(
    command_id: string,
    args: Record<string, unknown> = {}
  ) {
    const request_id = randomUUID()
    if (!peer) throw new Error('No active conversation socket')
    peer.send(
      JSON.stringify({
        client_command_request: {
          command_id,
          arguments: args,
          request_id,
          catalog_revision: 1,
        },
      })
    )
    await expect
      .poll(() => replies.has(request_id), { timeout: 20_000 })
      .toBe(true)
    return replies.get(request_id)
  }
  return {
    prompts,
    attachments,
    command,
    get catalog() {
      return catalog
    },
    finish(whole_response: string) {
      if (!peer) throw new Error('No active conversation socket')
      peer.send(JSON.stringify({ end_of_stream: { whole_response } }))
    },
  }
}

test(
  'Zookeeper applies personal instructions on the wire and opens a compatible Area with chat Undo',
  { tag: ['@web', '@zookeeper'] },
  async ({ page, context }, info) => {
    await mockCloudStorage(context)
    const wire = await mockApplicationChat(page)
    const { prompts, attachments, command } = wire
    await setup(context, page, info, [PROJECT_SHELL_FEATURE])
    await page.goto('/home')
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const prompt = page.getByRole('textbox', { name: 'Ask Zookeeper' })
    await prompt.waitFor()
    await page.evaluate(() => {
      localStorage.setItem('zds.zookeeper.instructionMode', 'append')
      localStorage.setItem('zds.zookeeper.zookeeper.md', 'Use blue fasteners.')
    })
    await prompt.fill('Show me the project files')
    await page.getByRole('button', { name: 'Send', exact: true }).click()
    const title = page.getByTestId('cmd-bar-arg-value')
    await title.fill('Example')
    await title.press('Enter')
    await expect.poll(() => prompts.length).toBe(1)
    expect(prompts[0]).toBe('Show me the project files')
    expect(attachments[0]?.get('zookeeper.md')).toBe('Use blue fasteners.')
    const usage = attachments[0]?.get('APP_USAGE.md')
    expect(usage).toContain('workspaces.inspect')
    expect(usage).toContain('docs.search')
    expect(wire.catalog).toContainEqual(
      expect.objectContaining({ id: 'docs.search' })
    )
    const docs = page.getByRole('region', { name: 'Docs', exact: true })
    const search = docs.getByRole('searchbox', { name: 'Search docs' })
    expect(await command('docs.search', { query: ' ' })).toMatchObject({
      status: 'rejected',
    })
    await expect(docs).toHaveCount(0)
    const lookup = await command('docs.search', { query: 'extrude solid' })
    const result = lookup?.result
    if (!isRecord(result) || !isArray(result.results))
      throw new Error('No docs results')
    const match = result.results.find(
      (hit) => isRecord(hit) && hit.title === 'Extrude Solid'
    )
    if (!isRecord(match) || typeof match.url !== 'string')
      throw new Error('Missing Extrude Solid URL')
    await expect(search).toHaveValue('extrude solid')
    await expect(
      docs.getByRole('button', { name: 'Extrude Solid', exact: true })
    ).toBeVisible()
    expect(result.displayed).toBe(true)
    await expect(page).toHaveURL(/workspace=home.preview/)
    const inspection = (await command('workspaces.inspect'))?.result
    if (!isRecord(inspection)) throw new Error('No area context')
    expect(inspection.areaContext).toContainEqual(
      expect.objectContaining({
        areaId: 'docs',
        actions: expect.arrayContaining([
          expect.objectContaining({ id: 'open' }),
        ]),
      })
    )
    const openDocs = (value: string) =>
      command('application.area', {
        area_id: 'docs',
        action: 'open',
        intent: 'explicit',
        value,
      })
    const opened = await openDocs(match.url)
    expect(opened, String(opened?.error)).toMatchObject({ status: 'succeeded' })
    await expect(
      docs.getByRole('article', { name: 'Extrude Solid' })
    ).toBeVisible()
    await expect(page).toHaveURL(/workspace=home.preview/)
    expect(await openDocs('https://example.org/docs')).toMatchObject({
      status: 'rejected',
    })
    await expect(
      docs.getByRole('article', { name: 'Extrude Solid' })
    ).toBeVisible()
    expect(
      await openDocs('https://zoo.dev/docs/zoo-design-studio/getting-started')
    ).toMatchObject({ status: 'succeeded' })
    await expect(docs).toHaveCount(1)
    await expect(
      docs.getByRole('article', { name: 'Getting Started' })
    ).toBeVisible()
    await docs.getByRole('button', { name: 'Back', exact: true }).click()
    await expect(
      docs.getByRole('article', { name: 'Extrude Solid' })
    ).toBeVisible()
    await docs.getByRole('button', { name: 'Back', exact: true }).click()
    await expect(search).toHaveValue('extrude solid')
    await command('docs.search', { query: 'zoo auth login' })
    await expect(docs).toHaveCount(1)
    await expect(search).toHaveValue('zoo auth login')
    await expect(
      docs.getByRole('button', { name: 'zoo auth login', exact: true })
    ).toBeVisible()
    expect(usage).not.toContain('Use blue fasteners.')
    expect(usage).not.toContain('home.preview')
    const chat = page.getByTestId('zookeeper-conversation-scroll')
    await expect(chat).toContainText('Show me the project files')
    await expect(chat).not.toContainText('blue fasteners')
    await chat.getByRole('button', { name: 'Undo all' }).click()
    await expect(docs).toHaveCount(0)
    expect(
      await command('docs.search', { query: 'extrude solid' })
    ).toMatchObject({
      status: 'succeeded',
      result: { displayed: false, results: expect.arrayContaining([match]) },
    })
    await expect(docs).toHaveCount(0)
    const initial = (await command('workspaces.inspect'))?.result
    if (!isRecord(initial)) throw new Error('No Home snapshot')
    const viewer = page.getByRole('region', { name: 'Modeling', exact: true })
    await expect(viewer).toHaveCount(0)
    expect(JSON.stringify(initial.layout)).not.toContain('kcl.modeling')
    expect(initial.areas).toContainEqual(
      expect.objectContaining({ areaId: 'kcl.modeling' })
    )
    expect(initial.areaContext).toContainEqual(
      expect.objectContaining({
        areaId: 'kcl.modeling',
        actions: expect.arrayContaining([
          expect.objectContaining({
            id: 'sketchToolbar',
            description: expect.stringContaining('cornerRectangle'),
          }),
        ]),
      })
    )
    expect(
      await command('application.area', {
        area_id: 'kcl.modeling',
        action: 'sketchToolbar',
        value: 'cornerRectangle',
        intent: 'proactive',
      })
    ).toMatchObject({ status: 'rejected' })
    await expect(viewer).toHaveCount(0)
    expect(
      await command('workspaces.select', {
        workspace_id: 'modeling',
        token: initial.token,
        intent: 'proactive',
      })
    ).toMatchObject({ status: 'succeeded' })
    await expect(page).toHaveURL(/workspace=modeling/)
    const modeling = (await command('workspaces.inspect'))?.result
    expect(JSON.stringify(modeling)).toContain('revealLine')
    const response = await command('application.area', {
      area_id: 'files',
      action: 'reveal',
      value: 'main.kcl',
      intent: 'explicit',
    })
    expect(response, String(response?.error)).toMatchObject({
      status: 'succeeded',
    })
    const tree = page.getByRole('tree', { name: 'Files Explorer' })
    await expect(
      tree.getByRole('treeitem', { name: 'main.kcl' })
    ).toHaveAttribute('aria-selected', 'true')
    await chat.getByRole('button', { name: 'Undo all' }).click()
    await expect(page).toHaveURL(/workspace=home.preview/)
    await expect(tree).toBeHidden()
    const state = (await command('workspaces.inspect'))?.result
    if (!isRecord(state)) throw new Error('No Workspace snapshot')
    expect(
      await command('workspaces.select', {
        workspace_id: 'modeling',
        token: state.token,
        intent: 'proactive',
      })
    ).toMatchObject({ status: 'rejected' })
    await expect(tree).toBeHidden()
    await page.evaluate(() =>
      localStorage.setItem('zds.zookeeper.instructionMode', 'default')
    )
    wire.finish('Done')
    const fullPrompt = 'What do you see?'.padEnd(5000, 'x')
    await prompt.fill(fullPrompt)
    await page.getByRole('button', { name: 'Send', exact: true }).click()
    await expect.poll(() => prompts.length).toBe(2)
    expect(prompts[1]).toBe(fullPrompt)
    expect([...attachments[1].keys()]).toEqual(['APP_USAGE.md'])
    expect(attachments[1].get('APP_USAGE.md')).not.toContain('blue fasteners')
    const home = (await command('workspaces.inspect'))?.result
    if (!isRecord(home)) throw new Error('No Home snapshot')
    expect(
      await command('workspaces.open', {
        area_id: 'kcl.modeling',
        token: home.token,
        intent: 'proactive',
      })
    ).toMatchObject({ status: 'succeeded' })
    await expect(viewer).toBeVisible()
    const dialog = page.getByRole('dialog', {
      name: 'Review personal instructions',
    })
    const proposal = { text: 'Put code on the right.' }
    const cancel = command('application.instructions', proposal)
    const preview = dialog.getByRole('textbox', {
      name: 'Proposed personal instructions',
    })
    await expect(preview).toHaveValue('Use blue fasteners.\n\n' + proposal.text)
    await expect(preview).not.toBeEditable()
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    expect(await cancel).toMatchObject({ status: 'rejected' })
    const personal = () =>
      page.evaluate(() => localStorage.getItem('zds.zookeeper.zookeeper.md'))
    expect(await personal()).toBe('Use blue fasteners.')
    const save = command('application.instructions', proposal)
    await dialog.getByRole('button', { name: 'Save instructions' }).click()
    expect(await save).toMatchObject({ status: 'succeeded' })
    expect(await personal()).toBe('Use blue fasteners.\n\n' + proposal.text)
    wire.finish('Done')
    await expect(
      page.getByRole('button', { name: 'Send', exact: true })
    ).toBeVisible()
    expect(
      await command('application.settings', { section: 'zookeeper' })
    ).toMatchObject({ status: 'rejected' })
    await expect(page).not.toHaveURL(/settings/)

    await prompt.fill('Show me Settings')
    await page.getByRole('button', { name: 'Send', exact: true }).click()
    await expect.poll(() => prompts.length).toBe(3)
    expect(prompts[2]).toBe('Show me Settings')
    expect(attachments[2].get('zookeeper.md')).toBe(
      'Use blue fasteners.\n\n' + proposal.text
    )
    await prompt.fill('create project')
    await page.getByRole('option', { name: /Create project/ }).click()
    await expect(page.getByTestId('command-bar')).toBeVisible()
    expect(
      await command('application.settings', { section: 'zookeeper' })
    ).toMatchObject({ status: 'rejected' })
    const resume = chat.getByRole('button', { name: 'Continue', exact: true })
    await expect(resume).toBeVisible()
    await expect(page).not.toHaveURL(/settings/)
    wire.finish('Waiting')
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('command-bar')).toBeHidden()
    await resume.click()
    await expect.poll(() => prompts.length).toBe(4)
    expect(prompts[3]).toContain('Continue the paused action')
    expect(
      await command('application.settings', { section: 'zookeeper' })
    ).toMatchObject({ status: 'succeeded' })
    await expect(
      page.getByRole('combobox', { name: 'System prompt' })
    ).toHaveValue('append')
  }
)

async function mockChat(
  page: Page,
  onPrompt?: (socket: WebSocketRoute) => void
) {
  await page.routeWebSocket('**/ws/ml/copilot**', (socket) => {
    socket.onMessage((frame) => {
      const message: unknown =
        typeof frame === 'string' ? JSON.parse(frame) : decode(frame)
      if (!isRecord(message)) return
      if (message.type === 'headers') {
        socket.send(
          JSON.stringify({ conversation_id: { conversation_id: randomUUID() } })
        )
      }
      if (message.type === 'user') onPrompt?.(socket)
    })
  })
}

test(
  'switching between completed chats in Recent Chats shows the latest reply',
  { tag: ['@web', '@zookeeper'] },
  async ({ page, context }, info) => {
    const { project } = await mockCloudStorage(context)
    await mockChat(page, (socket) => {
      const answer =
        'Check the mounting holes.\n\n'.repeat(40) + 'Checks complete.'
      socket.send(JSON.stringify({ end_of_stream: { whole_response: answer } }))
    })
    await setup(context, page, info, [PROJECT_SHELL_FEATURE])
    await page.goto(`/project/${project.id}`)
    const prompt = page.getByRole('textbox', { name: 'Ask Zookeeper' })
    const transcript = page.getByTestId('zookeeper-conversation-scroll')
    const recent = page.getByRole('region', { name: 'Recent Chats' })
    const lastLine = transcript.getByText('Checks complete.')
    async function ask(question: string) {
      await prompt.fill(question)
      await page.getByRole('button', { name: 'Send', exact: true }).click()
      await expect(transcript).toContainText(question)
      await expect(transcript).toContainText('Checks complete.')
    }
    await ask('Check the bracket')
    await page.getByRole('button', { name: 'New chat', exact: true }).click()
    await ask('Check the base plate')
    await transcript.evaluate((node) => node.scrollTo(0, 0))
    await expect(lastLine).not.toBeInViewport()
    await recent.getByRole('button', { name: /Check the bracket/ }).click()
    await expect(transcript).toContainText('Check the bracket')
    await expect(lastLine).toBeInViewport()

    await page.getByRole('button', { name: 'Collapse Zookeeper' }).click()
    await recent.getByRole('button', { name: /Check the base plate/ }).click()
    await expect(transcript).toContainText('Check the base plate')
    await expect(lastLine).toBeInViewport()
  }
)

test(
  'Zookeeper reveals Start Sketch before giving the first lesson in a new Home project',
  { tag: ['@web', '@zookeeper'] },
  async ({ page, context }, info) => {
    await mockCloudStorage(context, { mockModeling: false })
    const wire = await mockApplicationChat(page)
    await setup(context, page, info, [PROJECT_SHELL_FEATURE])
    await page.setViewportSize({ width: 1600, height: 900 })
    await page.goto('/home')
    const request = 'I’m new to Zoo. Can you teach me how to make a model?'
    await page.getByRole('textbox', { name: 'Ask Zookeeper' }).fill(request)
    await page.getByRole('button', { name: 'Send', exact: true }).click()
    const title = page.getByTestId('cmd-bar-arg-value')
    await title.fill('My first model')
    await title.press('Enter')
    await expect.poll(() => wire.prompts).toEqual([request])
    const viewer = page.getByRole('region', { name: 'Modeling', exact: true })
    await expect(viewer).toHaveCount(0)
    expect(wire.attachments[0].get('APP_USAGE.md')).toContain(
      'workspaces.inspect'
    )
    const before = (await wire.command('workspaces.inspect'))?.result
    if (!isRecord(before)) throw new Error('Missing Workspace inspection')
    expect(before.areaContext).toContainEqual(
      expect.objectContaining({ areaId: 'kcl.modeling', visible: false })
    )
    const instruction = 'Click Start Sketch and select the XY plane.'
    const guide = (text: string) =>
      wire.command('application.guide', {
        target: 'kcl.modeling.startSketch',
        instruction: text,
      })
    expect(wire.catalog).toContainEqual(
      expect.objectContaining({ id: 'application.guide' })
    )
    expect(
      await wire.command('application.guide', {
        target: 'kcl.modeling.exitSketch',
        instruction: 'Exit the sketch.',
      })
    ).toMatchObject({ status: 'rejected' })
    expect(await guide(' ')).toMatchObject({ status: 'rejected' })
    await expect(viewer).toHaveCount(0)
    await page.evaluate(() =>
      localStorage.setItem('zds.zookeeper.proactiveWorkspaces', 'false')
    )
    expect(await guide(instruction)).toMatchObject({ status: 'rejected' })
    await expect(viewer).toHaveCount(0)
    await page.evaluate(() =>
      localStorage.removeItem('zds.zookeeper.proactiveWorkspaces')
    )
    const result = await guide(instruction)
    expect(result, String(result?.error)).toMatchObject({
      status: 'succeeded',
      result: { armed: true, event: 'entered' },
    })
    await expect(page).toHaveURL(/workspace=home.preview/)
    const start = viewer.getByRole('button', {
      name: 'Start Sketch',
      exact: true,
    })
    await expect(start).toBeEnabled()
    await expect(start).toHaveAttribute('data-guided', '')
    await expect(start).toHaveCSS('outline-style', 'solid')
    const after = (await wire.command('workspaces.inspect'))?.result
    if (!isRecord(after)) throw new Error('Missing Workspace inspection')
    expect(after.areaContext).toContainEqual(
      expect.objectContaining({
        areaId: 'kcl.modeling',
        visible: true,
        state: expect.objectContaining({ startSketchAvailable: true }),
      })
    )
    wire.finish('Let’s make a model together.')
    await expect(page.getByText(instruction, { exact: true })).toBeVisible()
    await start.click()
    await expect(viewer.locator('[data-guided]')).toHaveCount(0)
    await expect(
      viewer.getByText('Select a plane or face to start sketching.')
    ).toBeVisible()
    expect(wire.prompts).toEqual([request])
  }
)

async function openSketchGuide(
  page: Page,
  context: BrowserContext,
  info: TestInfo,
  source?: string
) {
  const { project } = await mockCloudStorage(context, { mockModeling: false })
  if (source) project.files['main.kcl'] = source
  const wire = await mockApplicationChat(page)
  async function inspectSketch() {
    const result = (await wire.command('workspaces.inspect'))?.result
    if (!isRecord(result) || !isArray(result.areaContext))
      throw new Error('Missing Workspace inspection')
    const area = result.areaContext.find(
      (item) => isRecord(item) && item.areaId === 'kcl.modeling'
    )
    if (!isRecord(area) || !isRecord(area.state))
      throw new Error('Missing Modeling state')
    const sketch = area.state.sketch
    if (!isRecord(sketch) || typeof sketch.revision !== 'number')
      throw new Error('Missing sketch revision')
    return { ...sketch, revision: sketch.revision }
  }
  function sketchActivity(turn: number): unknown {
    expect([...wire.attachments[turn].keys()]).toEqual(['SKETCH_ACTIVITY.json'])
    const activity = wire.attachments[turn].get('SKETCH_ACTIVITY.json')
    if (!activity) throw new Error('No sketch activity in the follow-up')
    expect(activity.length).toBeLessThan(512)
    return JSON.parse(activity)
  }
  await setup(context, page, info, [PROJECT_SHELL_FEATURE])
  await page.setViewportSize({ width: 1600, height: 900 })
  await page.goto('/home')
  await page.getByRole('combobox', { name: 'Project', exact: true }).click()
  await page.getByRole('option', { name: project.title }).click()
  const viewer = page.getByRole('region', { name: 'Modeling', exact: true })
  await expect(
    viewer.getByRole('button', { name: 'Start Sketch' })
  ).toBeVisible({ timeout: 30000 })
  const prompt = page.getByRole('textbox', { name: 'Ask Zookeeper' })
  const send = page.getByRole('button', { name: 'Send', exact: true })
  const stopGuiding = page.getByRole('button', { name: 'Stop guiding' })
  const chat = page.getByTestId('zookeeper-conversation-scroll')
  return {
    wire,
    inspectSketch,
    sketchActivity,
    viewer,
    prompt,
    send,
    stopGuiding,
    chat,
  }
}

test(
  'Zookeeper continues after the user enters a sketch and stops guiding on request',
  { tag: ['@web', '@zookeeper'] },
  async ({ page, context }, info) => {
    const {
      wire,
      inspectSketch,
      sketchActivity,
      viewer,
      prompt,
      send,
      stopGuiding,
      chat,
    } = await openSketchGuide(page, context, info)
    const request = 'Could you help me through starting a sketch?'
    await prompt.fill(request)
    await send.click()
    await expect.poll(() => wire.prompts).toEqual([request])
    const initial = await inspectSketch()
    expect(initial).toMatchObject({ mode: 'inactive', recent: [] })
    const instruction = 'Start a sketch and pick a plane.'
    const start = viewer.getByRole('button', {
      name: 'Start Sketch',
      exact: true,
    })
    // The model can be ready while a UI restriction still disables the button.
    await start.evaluate((button) => button.setAttribute('disabled', ''))
    expect(
      await wire.command('application.guide', {
        target: 'kcl.modeling.startSketch',
        instruction,
      })
    ).toMatchObject({
      status: 'rejected',
      error: expect.stringContaining('disabled'),
    })
    await expect(chat.getByText(instruction, { exact: true })).toHaveCount(0)
    await start.evaluate((button) => button.removeAttribute('disabled'))
    expect(
      await wire.command('application.waitForSketch', {
        event: 'entered',
        after: initial.revision,
        instruction,
      })
    ).toMatchObject({
      status: 'succeeded',
      result: { armed: true, event: 'entered' },
    })
    wire.finish('I’ll guide you through it.')
    await expect(chat).toContainText('I’ll guide you through it.')
    await expect(start).toHaveAttribute('data-guided', '')
    await start.click()
    await expect(
      viewer.getByText('Select a plane or face to start sketching.')
    ).toBeVisible()
    await expect(chat.getByText(instruction, { exact: true })).toBeVisible()
    expect(wire.prompts).toEqual([request])
    const bounds = await viewer.boundingBox()
    if (!bounds) throw new Error('Missing Modeling viewport')
    await viewer.click({
      position: { x: bounds.width * 0.54, y: bounds.height * 0.59 },
    })
    const exit = viewer.getByRole('button', {
      name: 'Exit Sketch',
      exact: true,
    })
    await expect(exit).toBeEnabled({ timeout: 15_000 })
    await expect
      .poll(() => wire.prompts)
      .toEqual([request, 'Entered sketch mode'])
    expect(sketchActivity(1)).toMatchObject({
      mode: 'editing',
      recent: [{ event: 'entered' }],
    })
    await expect(
      chat.getByRole('status').filter({ hasText: 'Entered sketch mode' })
    ).toBeVisible()

    expect(
      await wire.command('application.guide', {
        target: 'kcl.modeling.exitSketch',
        instruction: 'Exit the sketch.',
      })
    ).toMatchObject({
      status: 'succeeded',
      result: { armed: true, event: 'exited' },
    })
    wire.finish('Let me know when you’re done.')
    await expect(chat).toContainText('Let me know when you’re done.')
    await expect(exit).toHaveAttribute('data-guided', '')
    await stopGuiding.click()
    await expect(stopGuiding).toBeHidden()
    await expect(exit).not.toHaveAttribute('data-guided', '')
    await exit.click()
    await expect(
      viewer.getByRole('button', { name: 'Start Sketch', exact: true })
    ).toBeEnabled()
    const next = 'What can I do next?'
    await prompt.fill(next)
    await send.click()
    await expect
      .poll(() => wire.prompts)
      .toEqual([request, 'Entered sketch mode', next])
    await expect(chat.getByTestId('ml-request-chat-bubble')).toHaveText([
      request,
      next,
    ])
  }
)

test(
  'Zookeeper sees sketch entry and exit on Home and continues only after the user finishes a circle',
  { tag: ['@web', '@zookeeper'] },
  async ({ page, context }, info) => {
    const {
      wire,
      inspectSketch,
      sketchActivity,
      viewer,
      prompt,
      send,
      stopGuiding,
      chat,
    } = await openSketchGuide(
      page,
      context,
      info,
      `@settings(kclVersion = 3.0)
sketch001 = sketch(on = XY) {
  circle(center = [0, 0], start = [10, 0])
  circle(center = [0, 0], start = [20, 0])
}`
    )
    const equip = (value: string) =>
      wire.command('application.area', {
        area_id: 'kcl.modeling',
        action: 'sketchToolbar',
        value,
        intent: 'explicit',
      })
    const more = viewer.getByRole('button', { name: 'More', exact: true })
    const less = viewer.getByRole('button', { name: 'Less', exact: true })
    const extrude = viewer.getByRole('button', { name: 'Extrude', exact: true })
    await expect(extrude).toBeHidden()
    await more.click()
    await expect(extrude).toBeVisible()
    await expect(extrude).toBeEnabled()
    await expect(less).toHaveAttribute('aria-expanded', 'true')
    await less.click()
    await expect(extrude).toBeHidden()
    await expect(more).toHaveAttribute('aria-expanded', 'false')
    const request =
      'Show me Corner Rectangle, then guide me through drawing a circle in sketch001.'
    await prompt.fill(request)
    await send.click()
    await expect.poll(() => wire.prompts).toEqual([request])
    expect(await equip('cornerRectangle sketch001')).toMatchObject({
      status: 'succeeded',
    })
    await expect(
      viewer.getByRole('button', { name: 'Corner Rectangle', pressed: true })
    ).toBeVisible({ timeout: 20000 })
    const entered = { event: 'entered', sketch: 'sketch001' }
    const drew = { event: 'drew', shape: 'circle', sketch: 'sketch001' }
    const exited = { event: 'exited', sketch: 'sketch001' }
    const editing = { mode: 'editing', recent: [entered] }
    const state = await inspectSketch()
    expect(state).toMatchObject(editing)
    expect(await equip('circleCenter')).toMatchObject({
      status: 'succeeded',
      result: { sketch: { revision: state.revision } },
    })
    await expect(
      viewer.getByRole('button', { name: 'Center Circle', pressed: true })
    ).toBeVisible({ timeout: 20000 })
    await expect(page).toHaveURL(/workspace=home\.preview/)
    await expect(prompt).toBeVisible()

    const instruction = 'Draw a circle on this plane.'
    const guidance = page.getByText(instruction, { exact: true })
    const armed = await wire.command('application.waitForSketch', {
      instruction,
      event: 'drew',
      after: state.revision,
    })
    expect(armed).toMatchObject({
      status: 'succeeded',
      result: { armed: true, event: 'drew' },
    })
    wire.finish('The circle tool is ready.')
    await expect(chat).toContainText('The circle tool is ready.')
    await expect(guidance).toBeVisible()
    await expect(stopGuiding).toBeVisible()
    const bounds = await viewer.boundingBox()
    if (!bounds) throw new Error('Missing Modeling viewport')
    const place = (x: number, y: number) =>
      viewer.click({ position: { x: bounds.width * x, y: bounds.height * y } })
    const handles = viewer.locator('[data-handle="sketch-point-handle"]')
    const initialCount = await handles.count()
    await place(0.72, 0.65)
    await expect(handles).not.toHaveCount(initialCount)
    await expect(guidance).toBeVisible()
    expect(wire.prompts).toEqual([request])
    await place(0.8, 0.73)
    await expect.poll(() => wire.prompts).toEqual([request, 'Drew a circle'])
    await expect(guidance).toBeHidden()
    await expect(stopGuiding).toBeHidden()
    await expect(
      chat.getByRole('status').filter({ hasText: 'Drew a circle' })
    ).toBeVisible()
    const userMessages = chat.getByTestId('ml-request-chat-bubble')
    await expect(userMessages).toHaveText([request])
    const drawn = { mode: 'editing', recent: [entered, drew] }
    expect(sketchActivity(1)).toMatchObject(drawn)
    expect(await inspectSketch()).toMatchObject(drawn)
    await viewer
      .getByRole('button', { name: 'Exit Sketch', exact: true })
      .click()
    const finished = { mode: 'inactive', recent: [entered, drew, exited] }
    await expect.poll(inspectSketch).toMatchObject(finished)

    wire.finish('Done')
    const question = 'What did I just draw?'
    await prompt.fill(question)
    await send.click()
    await expect
      .poll(() => wire.prompts)
      .toEqual([request, 'Drew a circle', question])
    expect(sketchActivity(2)).toMatchObject({
      mode: 'inactive',
      recent: [exited],
    })
    await expect(userMessages).toHaveText([request, question])
    await expect(chat).not.toContainText('Sketch activity (JSON)')
  }
)

test(
  'Home keeps resized and collapsed Areas when switching projects',
  { tag: ['@web', '@zookeeper'] },
  async ({ page, context }, info) => {
    const other = {
      id: randomUUID(),
      title: 'Second project',
      revision: '1',
      files: { 'main.kcl': '@settings(kclVersion = 3.0)\n' },
    }
    const { project } = await mockCloudStorage(context, {
      additionalProjects: [other],
    })
    await mockChat(page)
    await setup(context, page, info, [PROJECT_SHELL_FEATURE])
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.goto('/home')
    const picker = page.getByRole('combobox', { name: 'Project', exact: true })
    async function select(title: string) {
      await picker.click()
      await page.getByRole('option', { name: title }).click()
      await expect(picker).toHaveValue(title)
    }
    const viewer = page.getByRole('region', { name: 'Modeling', exact: true })
    const width = () =>
      viewer.evaluate((node) => Math.round(node.getBoundingClientRect().width))
    await select(project.title)
    const initial = await width()
    await page
      .locator('[data-layout-divider]:has(+ [data-panel-id="modeling-scene"])')
      .press('Shift+ArrowLeft')
    await expect.poll(width).toBeGreaterThan(initial)
    const resized = await width()
    await select(other.title)
    await expect.poll(width).toBe(resized)
    await viewer.getByRole('button', { name: 'Collapse Modeling' }).click()
    await select(project.title)
    await expect(
      page.getByRole('button', { name: 'Expand Modeling' })
    ).toBeVisible()
  }
)

test(
  'a new project starts in chat even after previewing another project on Home',
  { tag: ['@web', '@zookeeper'] },
  async ({ page, context }, info) => {
    await mockCloudStorage(context)
    await mockChat(page)
    await setup(context, page, info, [PROJECT_SHELL_FEATURE])
    await page.goto('/home')
    const picker = page.getByRole('combobox', { name: 'Project', exact: true })
    const viewer = page.getByRole('region', { name: 'Modeling', exact: true })
    const prompt = page.getByRole('textbox', { name: 'Ask Zookeeper' })
    await picker.click()
    await page.getByRole('option', { name: 'Cloud memory model' }).click()
    await expect(viewer).toBeVisible()
    await page.getByRole('button', { name: 'New chat', exact: true }).click()
    await expect(picker).toHaveValue('New project')
    await prompt.fill('What dimensions do you need?')
    await page.getByRole('button', { name: 'Send', exact: true }).click()
    const title = page.getByTestId('cmd-bar-arg-value')
    await title.fill('Empty project')
    await title.press('Enter')
    await expect(
      page.getByTestId('zookeeper-conversation-scroll')
    ).toContainText('What dimensions do you need?')
    await expect(viewer).toHaveCount(0)
    await picker.click()
    await page.getByRole('option', { name: 'Cloud memory model' }).click()
    await expect(viewer).toBeVisible()
    await viewer.getByRole('button', { name: 'Collapse Modeling' }).click()
    await expect(
      page.getByRole('button', { name: 'Expand Modeling' })
    ).toBeVisible()
    // Keep the saved layout when appSetup runs again in this browser tab.
    await page.evaluate(
      ({ keys, scope }) => {
        for (const key of keys) sessionStorage.setItem(key, scope)
      },
      {
        keys: [PLAYWRIGHT_TEST_SCOPE_KEY, PLAYWRIGHT_STORAGE_SCOPE_KEY],
        scope: info.testId,
      }
    )
    await page.reload()
    await prompt.waitFor()
    await expect(
      page.getByRole('button', { name: 'Expand Modeling' })
    ).toBeVisible()
    await expect(viewer).toHaveCount(0)
  }
)

test(
  'Home keeps chat and reasoning within the composer as the pane resizes',
  { tag: ['@web', '@zookeeper'] },
  async ({ page, context }, info) => {
    await mockCloudStorage(context)
    await mockChat(page, (socket) => {
      socket.send(
        JSON.stringify({
          activity: { kind: 'commentary', text: 'Checking the dimensions.' },
        })
      )
      socket.send(
        JSON.stringify({ delta: { delta: 'How thick is the plate?' } })
      )
    })
    await setup(context, page, info, [PROJECT_SHELL_FEATURE])
    await page.goto('/home')
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const prompt = page.getByRole('textbox', { name: 'Ask Zookeeper' })
    await prompt.fill('Design a mounting plate')
    await page.getByRole('button', { name: 'Send', exact: true }).click()
    const title = page.getByTestId('cmd-bar-arg-value')
    await title.fill('Mounting plate')
    await title.press('Enter')
    const activity = page.getByTestId('zookeeper-activity-card')
    await expect(activity).toBeVisible()
    const answer = page.getByTestId('ml-response-chat-bubble')
    await expect(answer).toContainText('How thick is the plate?')
    async function checkColumn(width: number) {
      await page.setViewportSize({ width, height: 900 })
      const input = await page
        .locator('[data-zookeeper-prompt]')
        .filter({ has: prompt })
        .boundingBox()
      if (!input) throw new Error('Expected a visible composer')
      for (const item of [
        page.getByTestId('ml-request-chat-bubble'),
        activity,
        answer,
      ]) {
        const box = await item.boundingBox()
        if (!box) throw new Error('Expected a visible chat item')
        expect(box.x).toBeGreaterThanOrEqual(input.x)
        expect(box.x + box.width).toBeLessThanOrEqual(input.x + input.width)
      }
    }
    await checkColumn(1440)
    const reasoningMotion = () =>
      Promise.all([
        activity.evaluate(
          (card) => getComputedStyle(card, '::before').animationName
        ),
        activity
          .locator('.zk-activity-pulse')
          .evaluate((bar) => getComputedStyle(bar).animationName),
      ])
    expect(await reasoningMotion()).toEqual(['none', 'none'])
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await expect
      .poll(reasoningMotion)
      .toEqual(['zk-activity-border-chase', 'zk-activity-pulse'])
    await page.getByTestId('settings-link').click()
    await page.getByRole('radio', { name: 'User' }).click()
    await page.getByTestId('reduceMotion').getByRole('checkbox').press('Space')
    await page
      .getByRole('dialog')
      .getByRole('button', { name: 'close' })
      .click()
    await expect.poll(reasoningMotion).toEqual(['none', 'none'])
    await activity.click()
    await expect(activity.getByText('Hide activity')).toBeVisible()
    await checkColumn(500)
  }
)

for (const { project, reduceMotion } of [
  { project: 'new', reduceMotion: undefined },
  { project: 'existing', reduceMotion: undefined },
  { project: 'new', reduceMotion: 'system' },
  { project: 'new', reduceMotion: 'app' },
]) {
  test(
    reduceMotion
      ? 'the first prompt docks immediately with reduced motion enabled by the ' +
          reduceMotion
      : `the first prompt slides to the bottom of Home for ${project} projects`,
    { tag: ['@web', '@zookeeper'] },
    async ({ page, context }, info) => {
      await page.setViewportSize({ width: 1440, height: 1320 })
      await mockCloudStorage(context)
      await mockChat(page)
      await setup(context, page, info, [PROJECT_SHELL_FEATURE])
      await page.emulateMedia({
        reducedMotion: reduceMotion === 'system' ? 'reduce' : 'no-preference',
      })
      await page.goto('/home')
      if (reduceMotion === 'app') {
        await page.getByTestId('settings-link').click()
        const motion = page.getByTestId('reduceMotion')
        await motion.getByText('On', { exact: true }).click()
        await expect(motion.getByRole('checkbox')).toBeChecked()
        await expect(page.locator('html')).toHaveAttribute(
          'data-reduce-motion',
          ''
        )
        await page
          .getByRole('dialog')
          .getByRole('button', { name: 'close' })
          .click()
      }
      const prompt = page.getByRole('textbox', { name: 'Ask Zookeeper' })
      const send = page.getByRole('button', { name: 'Send', exact: true })
      if (project === 'existing') {
        await page
          .getByRole('combobox', { name: 'Project', exact: true })
          .click()
        await page.getByRole('option', { name: 'Cloud memory model' }).click()
        await expect(
          page.getByRole('region', { name: 'Modeling', exact: true })
        ).toBeVisible()
      }
      await prompt.fill('Design a key')
      const title = page.getByTestId('cmd-bar-arg-value')
      if (project === 'new') {
        await send.click()
        await title.fill('Key')
      } else {
        await expect(send).toBeVisible()
      }
      const samples = await page.evaluateHandle(() => {
        const positions: number[] = []
        let missingFrames = 0
        let frame: number
        function sample() {
          const field = document.querySelector(
            'textarea[data-zookeeper-composer]'
          )
          if (
            field?.checkVisibility({
              checkOpacity: true,
              checkVisibilityCSS: true,
            })
          )
            positions.push(field.getBoundingClientRect().top)
          else missingFrames++
          frame = requestAnimationFrame(sample)
        }
        sample()
        return async () => {
          const field = document.querySelector(
            'textarea[data-zookeeper-composer]'
          )
          const slides = document
            .getAnimations()
            .filter(
              ({ effect }) =>
                effect instanceof KeyframeEffect &&
                effect.target?.contains(field)
            )
          await Promise.allSettled(
            slides.map((animation) => animation.finished)
          )
          await new Promise(requestAnimationFrame)
          cancelAnimationFrame(frame)
          return { positions, missingFrames }
        }
      })
      if (project === 'new') await title.press('Enter')
      else await send.click()
      await expect(page.getByTestId('ml-request-chat-bubble')).toBeVisible()
      await expect
        .poll(() =>
          prompt.evaluate((field) => {
            const area = field.closest('[data-area-type="ttc"]')
            const box = field.closest('[data-zookeeper-prompt]')
            if (!area || !box) return Infinity
            return Math.abs(
              area.getBoundingClientRect().bottom -
                box.getBoundingClientRect().bottom
            )
          })
        )
        .toBeLessThanOrEqual(9)
      const { positions, missingFrames } = await samples.evaluate((finish) =>
        finish()
      )
      expect(missingFrames).toBe(0)
      const start = positions[0]
      const end = positions.at(-1) ?? start
      expect(end - start).toBeGreaterThan(100)
      // Once the field reaches the bottom, it must not jump back to the center.
      const arrival = positions.findIndex((top) => top >= end - 1)
      expect(positions.slice(arrival).every((top) => top >= end - 1)).toBe(true)
      const intermediate = new Set(
        positions.filter((top) => top > start + 1 && top < end - 1)
      )
      if (reduceMotion) expect(intermediate.size).toBe(0)
      else expect(intermediate.size).toBeGreaterThan(2)
      expect(positions.every((top) => top <= end + 1)).toBe(true)
      await expect(
        page.getByRole('button', { name: 'Queue', exact: true })
      ).toBeVisible()
      await expect(
        page
          .getByTestId('zookeeper-conversation-scroll')
          .locator('.bg-ml-green.animate-shimmer')
      ).toHaveCount(0)
    }
  )
}

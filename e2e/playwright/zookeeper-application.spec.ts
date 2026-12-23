import { openPane } from '@e2e/playwright/lib/paneSupport'
import { openUserSettings } from '@e2e/playwright/lib/settingsSupport'
import { expect, test } from '@e2e/playwright/base-test'
import {
  PLAYWRIGHT_STORAGE_SCOPE_KEY,
  PLAYWRIGHT_TEST_SCOPE_KEY,
  setup,
} from '@e2e/playwright/lib/appSetup'
import { mockCloudStorage } from '@e2e/playwright/lib/cloudStorageFixture'
import { setProjectIdInProjectTomlContents } from '@src/lib/projectTomlMetadata'
import { isArray, isRecord } from '@src/lib/utils'
import { decode } from '@msgpack/msgpack'
import type { Locator, Page, WebSocketRoute } from '@playwright/test'
import { randomUUID } from 'node:crypto'

test(
  'Zookeeper applies personal instructions on the wire and opens a compatible Area with chat Undo',
  { tag: ['@web', '@zookeeper'] },
  async ({ page, context }, info) => {
    const { user } = await mockCloudStorage(context)
    const prefix = `zds.zookeeper.user.${user.id}.`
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
            expect(file.metadata).toMatchObject({ zds_instruction: file.name })
            expect(file.mimetype).toBe('text/markdown')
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
      await expect.poll(() => replies.has(request_id)).toBe(true)
      return replies.get(request_id)
    }
    await setup(context, page, info, [], { useDefaultWorkspace: true })
    await page.goto('/home')
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const prompt = page.getByRole('textbox', { name: 'Ask Zookeeper' })
    await prompt.waitFor()
    await page.evaluate((prefix) => {
      localStorage.setItem(prefix + 'instructionMode', 'append')
      localStorage.setItem(prefix + 'zookeeper.md', 'Use blue fasteners.')
    }, prefix)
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
    expect(usage).toContain('workspaces.open')
    for (const term of [/\bviewer\b/i, /\bmodeling\b/i, /\bworkspace\b/i]) {
      expect(catalog).toContainEqual(
        expect.objectContaining({
          id: 'workspaces.open',
          description: expect.stringMatching(term),
        })
      )
    }
    expect(usage).toContain('docs.search')
    expect(catalog).toContainEqual(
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
    await page.evaluate(
      (prefix) => localStorage.setItem(prefix + 'instructionMode', 'default'),
      prefix
    )
    peer?.send(JSON.stringify({ end_of_stream: { whole_response: 'Done' } }))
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
      page.evaluate(
        (prefix) => localStorage.getItem(prefix + 'zookeeper.md'),
        prefix
      )
    expect(await personal()).toBe('Use blue fasteners.')
    const save = command('application.instructions', proposal)
    await dialog.getByRole('button', { name: 'Save instructions' }).click()
    expect(await save).toMatchObject({ status: 'succeeded' })
    expect(await personal()).toBe('Use blue fasteners.\n\n' + proposal.text)
    peer?.send(JSON.stringify({ end_of_stream: { whole_response: 'Done' } }))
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
    peer?.send(JSON.stringify({ end_of_stream: { whole_response: 'Waiting' } }))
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

async function preserveStorageOnReload(page: Page, scope: string) {
  await page.evaluate(
    ({ keys, scope }) => {
      for (const key of keys) sessionStorage.setItem(key, scope)
    },
    { keys: [PLAYWRIGHT_TEST_SCOPE_KEY, PLAYWRIGHT_STORAGE_SCOPE_KEY], scope }
  )
}

test(
  'Zookeeper keeps personal instructions separate across accounts in the same browser',
  { tag: ['@web', '@browsers', '@zookeeper'] },
  async ({ page, context }, info) => {
    const { user } = await mockCloudStorage(context)
    const firstAccount = user.id
    await setup(context, page, info, [], { reload: false })
    await page.goto('/home/settings?tab=user#zookeeperInstructions')
    await preserveStorageOnReload(page, info.testId)
    const mode = page.getByRole('combobox', { name: 'System prompt' })
    const text = page.getByRole('textbox', { name: 'Personal instructions' })
    const save = page.getByRole('button', { name: 'Save instructions' })
    const proactive = page.getByRole('checkbox', {
      name: 'Allow proactive Workspace changes',
    })
    await proactive.uncheck()
    await mode.selectOption('append')
    await text.fill('Use blue fasteners.')
    await save.click()
    await expect(save).toBeHidden()

    user.id = randomUUID()
    await page.reload()
    await expect(mode).toBeEnabled()
    await expect(mode).toHaveValue('default')
    await expect(proactive).toBeChecked()
    await mode.selectOption('replace')
    await expect(text).toHaveValue('')
    await text.fill('Use red fasteners.')
    await save.click()
    await expect(save).toBeHidden()

    user.id = firstAccount
    await page.reload()
    await expect(mode).toHaveValue('append')
    await expect(text).toHaveValue('Use blue fasteners.')
    await expect(proactive).not.toBeChecked()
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
  'Copy follows the hovered reply without moving the next message',
  { tag: ['@web', '@browsers', '@zookeeper'] },
  async ({ page, context }, info) => {
    await page.setViewportSize({ width: 1440, height: 1100 })
    const { project } = await mockCloudStorage(context)
    await mockChat(page, (socket) => {
      socket.send(
        JSON.stringify({
          end_of_stream: { whole_response: 'Checks complete.' },
        })
      )
    })
    await setup(context, page, info, [], { useDefaultWorkspace: true })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.goto(`/project/${project.id}`)
    const prompt = page.getByRole('textbox', { name: 'Ask Zookeeper' })
    const transcript = page.getByTestId('zookeeper-conversation-scroll')
    const copies = transcript.getByRole('button', { name: 'Copy to clipboard' })
    for (const [index, question] of [
      'Check the bracket',
      'Check the plate',
    ].entries()) {
      await prompt.fill(question)
      await page.getByRole('button', { name: 'Send', exact: true }).click()
      await expect(copies).toHaveCount(index + 1)
    }

    const answers = transcript.getByTestId('ml-response-chat-bubble')
    await prompt.hover()
    await expect(copies.first()).toHaveCSS('opacity', '0')
    const before = await answers.last().boundingBox()
    await answers.first().hover()
    await expect(copies.first()).toHaveCSS('opacity', '1')
    await expect(copies.last()).toHaveCSS('opacity', '0')
    await copies.first().hover()
    await expect(copies.first()).toHaveCSS('opacity', '1')
    expect(await answers.last().boundingBox()).toEqual(before)
    await answers.last().hover()
    await expect(copies.first()).toHaveCSS('opacity', '0')
    await expect(copies.last()).toHaveCSS('opacity', '1')

    await prompt.hover()
    await copies.first().focus()
    await page.keyboard.press('Tab')
    await expect(copies.last()).toBeFocused()
    await expect(copies.last()).toHaveCSS('opacity', '1')
  }
)

test(
  'switching between completed chats in both Chats views shows the latest reply',
  { tag: ['@web', '@zookeeper'] },
  async ({ page, context }, info) => {
    const { project } = await mockCloudStorage(context)
    const settings = setProjectIdInProjectTomlContents(
      project.files['project.toml'].toString(),
      randomUUID()
    )
    if (settings instanceof Error) throw settings
    project.files['project.toml'] = settings
    const questions = new Map<string, string>()
    const reply = JSON.stringify({
      end_of_stream: {
        whole_response:
          'Check the mounting holes.\n\n'.repeat(40) + 'Checks complete.',
      },
    })
    await page.routeWebSocket('**/ws/ml/copilot**', (socket) => {
      const id =
        new URL(socket.url()).searchParams.get('conversation_id') ??
        randomUUID()
      socket.onMessage((frame) => {
        const message: unknown =
          typeof frame === 'string' ? JSON.parse(frame) : decode(frame)
        if (!isRecord(message)) return
        if (message.type === 'headers') {
          const question = questions.get(id)
          if (question) {
            socket.send(JSON.stringify({ type: 'user', content: question }))
            socket.send(reply)
          }
          socket.send(
            JSON.stringify({ conversation_id: { conversation_id: id } })
          )
        }
        if (message.type === 'user' && typeof message.content === 'string') {
          questions.set(id, message.content)
          socket.send(reply)
        }
      })
    })
    await setup(context, page, info, [], { useDefaultWorkspace: true })
    await page.goto(`/project/${project.id}`)
    const prompt = page.getByRole('textbox', { name: 'Ask Zookeeper' })
    const transcript = page.getByTestId('zookeeper-conversation-scroll')
    const chats = page.getByRole('region', { name: 'Chats', exact: true })
    await openPane(page, 'recent-chats')
    const lastLine = transcript.getByText('Checks complete.')
    async function ask(question: string) {
      await prompt.fill(question)
      await page.getByRole('button', { name: 'Send', exact: true }).click()
      await expect(transcript).toContainText(question)
      await expect(transcript).toContainText('Checks complete.')
    }
    await ask('Check the bracket')
    const url = page.url()
    await prompt.fill('Unsent reply')
    await page
      .getByRole('region', { name: 'Zookeeper', exact: true })
      .getByRole('button', { name: 'New chat', exact: true })
      .click()
    await page.getByRole('menuitem', { name: `In ${project.title}` }).click()
    await expect(prompt).toHaveValue('')
    await expect(prompt).toBeFocused()
    await expect(page).toHaveURL(url)
    await ask('Check the base plate')
    await transcript.evaluate((node) => node.scrollTo(0, 0))
    await expect(lastLine).not.toBeInViewport()
    const bracket = chats.getByRole('button', { name: /Check the bracket/ })
    const plate = chats.getByRole('button', { name: /Check the base plate/ })
    async function checkSelection(selected: Locator, inactive: Locator) {
      await page.mouse.move(0, 0)
      const transparent = 'rgba(0, 0, 0, 0)'
      await expect(selected).toHaveAttribute('aria-current', 'true')
      await expect(inactive).toHaveCSS('background-color', transparent)
      await expect(selected).not.toHaveCSS('background-color', transparent)
      await expect(selected).toHaveCSS('box-shadow', 'none')
      expect(
        await selected.evaluate(
          (el) => getComputedStyle(el, '::before').content
        )
      ).toBe('none')
    }
    await expect(
      chats.getByRole('button', { name: 'Recent', pressed: true })
    ).toBeVisible()
    await bracket.click()
    await expect(transcript).toContainText('Check the bracket')
    await expect(prompt).toHaveValue('Unsent reply')
    await expect(lastLine).toBeInViewport()
    await checkSelection(bracket, plate)

    await chats.getByRole('button', { name: 'By project' }).click()
    await expect(
      chats.getByRole('button', { name: project.title, expanded: true })
    ).toBeVisible()
    await expect(bracket).toHaveAttribute('aria-current', 'true')
    await page.getByRole('button', { name: 'Collapse Zookeeper' }).click()
    await plate.click()
    await expect(transcript).toContainText('Check the base plate')
    await expect(lastLine).toBeInViewport()
    await checkSelection(plate, bracket)
  }
)

test(
  'Home modeling shortcuts open editable Areas and reuse collapsed ones',
  { tag: ['@web', '@zookeeper'] },
  async ({ page, context }, info) => {
    const { project } = await mockCloudStorage(context, { mockModeling: false })
    project.files['main.kcl'] = `@settings(kclVersion = 3.0)
sketch001 = sketch(on = XY) {
  circle1 = circle(center = [var 0mm, var 0mm], start = [var 10mm, var 0mm])
}
region001 = region(segments = [sketch001.circle1])
extrude001 = extrude(region001, length = 5)`
    await mockChat(page)
    await setup(context, page, info, [])
    await page.goto('/home')
    await page.getByRole('combobox', { name: 'Project', exact: true }).click()
    await page.getByRole('option', { name: project.title }).click()
    const viewer = page.getByRole('region', { name: 'Modeling', exact: true })
    const tool = (name: string) =>
      viewer.getByRole('button', { name, exact: true })
    const tree = page.getByTestId('area-kcl.feature-tree')
    await expect(tool('Show toolbar')).toBeVisible({ timeout: 30000 })
    await expect(viewer.getByTestId('toolbar')).toHaveCount(0)
    await tool('Feature Tree').click()
    await expect(tree).toBeVisible()
    await tree.getByText('extrude001', { exact: true }).dblclick()
    const dialog = page.getByTestId('modeling-dialog')
    await expect(dialog).toBeVisible()
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
    await tree.getByRole('button', { name: 'Feature Tree menu' }).click()
    await page.getByText('Create parameter', { exact: true }).click()
    const palette = page.getByTestId('command-bar-wrapper')
    await expect(palette).toContainText('Create parameter')
    await page.keyboard.press('Escape')
    await expect(palette).toBeHidden()
    await tool('Project Files').click()
    await expect(page.getByRole('treeitem', { name: 'main.kcl' })).toBeVisible()
    await tool('KCL').click()
    await expect(
      page.getByTestId('area-editors.code').locator('.cm-content')
    ).toBeEditable()
    await tree.getByRole('button', { name: 'Collapse Feature Tree' }).click()
    await tool('Feature Tree').click()
    await tool('Feature Tree').click()
    await expect(tree).toHaveCount(1)
    await tool('Show toolbar').click()
    await tool('Start Sketch').click()
    await tree.getByRole('button', { name: /Top plane/ }).click()
    await expect(tool('Exit Sketch')).toBeEnabled({ timeout: 15000 })
    await tool('Corner Rectangle').click()
    await expect(tool('Corner Rectangle')).toHaveAttribute(
      'aria-pressed',
      'true'
    )
    await tool('Exit Sketch').click()
    await expect(tool('Start Sketch')).toBeEnabled({ timeout: 15000 })
    await expect(tool('Open in Design')).toBeVisible()
  }
)

test(
  'Open in Design follows the locked Home model while reading notes',
  { tag: ['@web', '@zookeeper'] },
  async ({ page, context }, info) => {
    const { project } = await mockCloudStorage(context)
    project.files['notes.txt'] = 'Assembly notes'
    await mockChat(page)
    await setup(context, page, info, [], { reload: false })
    await page.goto(
      `/project/${project.id}?workspace=home.preview&file=main.kcl`
    )
    const model = page.getByRole('region', { name: 'Modeling', exact: true })
    const tool = (name: string) =>
      model.getByRole('button', { name, exact: true })
    await tool('Project Files').click()
    await tool('Lock to this file').click()
    const notes = page.getByRole('treeitem', { name: 'notes.txt' })
    await notes.click()
    await expect(notes).toHaveAttribute('aria-selected', 'true')
    await expect(tool('Open in Design')).toBeVisible()
    await tool('Open in Design').click()
    await expect(page).toHaveURL(
      (url) =>
        url.searchParams.get('workspace') === 'modeling' &&
        url.searchParams.get('file') === 'main.kcl'
    )
    await page.getByRole('link', { name: 'Home', exact: true }).click()
    await expect(notes).toHaveAttribute('aria-selected', 'true')
  }
)

test(
  'Open in Design keeps Home and restores the toolbar for each file',
  { tag: ['@web', '@browsers', '@zookeeper'] },
  async ({ page, context }, info) => {
    const { project } = await mockCloudStorage(context, { mockModeling: false })
    project.files['plate.kcl'] = project.files['main.kcl']
    await mockChat(page)
    await setup(context, page, info, [])
    await page.goto('/home')
    await page.getByRole('combobox', { name: 'Project', exact: true }).click()
    await page.getByRole('option', { name: project.title }).click()
    const tabs = page.getByRole('navigation', { name: 'Workspace tabs' })
    const home = tabs.getByRole('link', { name: 'Home', exact: true })
    const viewer = page.getByRole('region', { name: 'Modeling', exact: true })
    const tool = (name: string) =>
      viewer.getByRole('button', { name, exact: true })
    const file = (name: string) =>
      page.getByRole('treeitem', { name, exact: true })
    const openDesign = async () => {
      await tool('Open in Design').click()
      await expect(tool('Open in Design')).toHaveCount(0)
      await expect(tool('Start Sketch')).toBeEnabled({ timeout: 30000 })
      await expect(tabs.getByRole('link')).toHaveCount(2)
      await expect(tool('Show toolbar')).toHaveCount(0)
      await expect(tool('More')).toHaveCount(0)
    }
    await expect(tool('Show toolbar')).toBeEnabled({ timeout: 30000 })
    await tool('Project Files').click()
    await tool('Show toolbar').click()
    await openDesign()
    await home.click()
    await expect(file('main.kcl')).toBeVisible()
    await tool('More').click()
    await file('plate.kcl').click()
    await expect(tool('Show toolbar')).toBeEnabled({ timeout: 30000 })
    await file('main.kcl').click()
    await expect(tool('Less')).toBeVisible({ timeout: 30000 })
    await openDesign()
    await home.click()
    await expect(tool('Less')).toBeVisible({ timeout: 30000 })
    await tool('Hide toolbar').click()
    await openDesign()
    await home.click()
    await expect(tool('Show toolbar')).toBeEnabled({ timeout: 30000 })
  }
)

test(
  'Zookeeper switches sketch tools in Design after opening a Home preview',
  { tag: ['@web', '@zookeeper'] },
  async ({ page, context }, info) => {
    const { project } = await mockCloudStorage(context, { mockModeling: false })
    project.files['main.kcl'] = `@settings(kclVersion = 3.0)
sketch001 = sketch(on = XY) {
  circle(center = [0, 0], start = [10, 0])
  circle(center = [0, 0], start = [20, 0])
}`
    let peer: WebSocketRoute | undefined
    function equip(value: string) {
      if (!peer) throw new Error('No active chat')
      peer.send(
        JSON.stringify({
          client_command_request: {
            request_id: randomUUID(),
            catalog_revision: 1,
            command_id: 'application.area',
            arguments: {
              area_id: 'kcl.modeling',
              action: 'sketchToolbar',
              value,
              intent: 'explicit',
            },
          },
        })
      )
    }
    await mockChat(page, (socket) => {
      peer = socket
      equip('cornerRectangle sketch001')
    })
    await setup(context, page, info, [])
    await page.goto('/home')
    await page.getByRole('combobox', { name: 'Project', exact: true }).click()
    await page.getByRole('option', { name: project.title }).click()
    const viewer = page.getByRole('region', { name: 'Modeling', exact: true })
    await expect(viewer).toBeVisible({ timeout: 30000 })
    const start = viewer.getByRole('button', { name: 'Start Sketch' })
    const more = viewer.getByRole('button', { name: 'More', exact: true })
    const showToolbar = viewer.getByRole('button', { name: 'Show toolbar' })
    await expect(showToolbar).toBeVisible({ timeout: 30000 })
    await expect(start).toHaveCount(0)
    await showToolbar.click()
    await expect(start).toBeEnabled({ timeout: 30000 })
    await more.click()
    await viewer.getByRole('button', { name: 'Less', exact: true }).click()
    await viewer.getByRole('button', { name: 'Hide toolbar' }).click()
    await expect(start).toHaveCount(0)
    await showToolbar.click()
    await start.click()
    await viewer.getByRole('button', { name: 'Cancel Sketch' }).click()
    await expect(more).toBeVisible()
    await viewer.getByRole('button', { name: 'Open in Design' }).click()
    await expect(
      viewer.getByRole('button', { name: 'Open in Design' })
    ).toHaveCount(0)
    await expect(start).toBeVisible({ timeout: 30000 })
    await expect(more).toHaveCount(0)
    await expect(showToolbar).toHaveCount(0)
    await expect(
      viewer.getByRole('group', { name: 'Modeling shortcuts' })
    ).toHaveCount(0)
    await page.getByRole('button', { name: 'Expand Zookeeper' }).click()
    const prompt = page.getByRole('textbox', { name: 'Ask Zookeeper' })
    await prompt.fill(
      'Let me draw rectangles alongside the circles in sketch001.'
    )
    await page.getByRole('button', { name: 'Send', exact: true }).click()
    await expect(
      viewer.getByRole('button', { name: 'Corner Rectangle', pressed: true })
    ).toBeVisible({ timeout: 20000 })
    equip('circleCenter')
    await expect(
      viewer.getByRole('button', { name: 'Center Circle', pressed: true })
    ).toBeVisible({ timeout: 20000 })
    await expect(page).not.toHaveURL(/workspace=home\.preview/)
    await expect(prompt).toBeVisible()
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
    await setup(context, page, info, [])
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
    await mockChat(page, (socket) => {
      socket.send(
        JSON.stringify({ end_of_stream: { whole_response: 'Send the width.' } })
      )
    })
    await setup(context, page, info, [])
    await page.goto('/home')
    const picker = page.getByRole('combobox', { name: 'Project', exact: true })
    const viewer = page.getByRole('region', { name: 'Modeling', exact: true })
    const prompt = page.getByRole('textbox', { name: 'Ask Zookeeper' })
    await picker.click()
    await page.getByRole('option', { name: 'Cloud memory model' }).click()
    await expect(viewer).toBeVisible()
    await picker.click()
    await page.getByRole('option', { name: 'New project', exact: true }).click()
    await expect(picker).toHaveValue('New project')
    await prompt.fill('What dimensions do you need?')
    await page.getByRole('button', { name: 'Send', exact: true }).click()
    const title = page.getByTestId('cmd-bar-arg-value')
    await title.fill('Empty project')
    await title.press('Enter')
    await expect(
      page.getByTestId('zookeeper-conversation-scroll')
    ).toContainText('What dimensions do you need?')
    await expect(
      page.getByRole('button', { name: 'Send', exact: true })
    ).toBeVisible()
    await expect(viewer).toHaveCount(0)
    await picker.click()
    await page.getByRole('option', { name: 'Cloud memory model' }).click()
    await expect(viewer).toBeVisible()
    await viewer.getByRole('button', { name: 'Collapse Modeling' }).click()
    await expect(
      page.getByRole('button', { name: 'Expand Modeling' })
    ).toBeVisible()
    await preserveStorageOnReload(page, info.testId)
    await page.reload()
    await prompt.waitFor()
    await expect(
      page.getByRole('button', { name: 'Expand Modeling' })
    ).toHaveCount(0)
    await expect(viewer).toBeVisible()
  }
)

test(
  'Home keeps chat and reasoning within the composer as the pane resizes',
  { tag: ['@web', '@zookeeper'] },
  async ({ page, context }, info) => {
    await mockCloudStorage(context)
    let peer: WebSocketRoute | undefined
    await mockChat(page, (socket) => {
      peer = socket
      socket.send(
        JSON.stringify({
          activity: { kind: 'commentary', text: 'Checking the dimensions.' },
        })
      )
      socket.send(
        JSON.stringify({ delta: { delta: 'How thick is the plate?' } })
      )
    })
    await setup(context, page, info, [])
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
    const message = page
      .getByTestId('ml-request-chat-bubble')
      .getByText('Design a mounting plate')
    await expect(message).toHaveCSS('height', '32px')
    expect(
      await message.evaluate((el) => getComputedStyle(el, '::before').content)
    ).toBe('none')
    await expect(
      page.locator('[data-zookeeper-request]').getByText(/ago$/)
    ).toHaveCSS('text-align', 'right')
    const fill = await activity.evaluate(
      (el) => getComputedStyle(el).backgroundColor
    )
    expect(fill).not.toBe('rgba(0, 0, 0, 0)')
    await expect(message).not.toHaveCSS('background-color', fill)
    await expect(activity).toHaveCSS('border-color', fill)
    await activity.hover()
    await expect(activity).toHaveCSS('border-color', fill)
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
    await openUserSettings(page)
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
    await expect(activity).toHaveCSS('border-color', fill)
    peer?.send(
      JSON.stringify({
        end_of_stream: { whole_response: 'How thick is the plate?' },
      })
    )
    await expect(activity.getByText('View activity')).toBeVisible()
    await expect(activity).toHaveCSS('border-width', '0px')
    await expect(activity).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
    const duration = await activity
      .getByText('Worked', { exact: true })
      .boundingBox()
    const details = await activity.getByText('View activity').boundingBox()
    if (!duration || !details) throw new Error('Expected activity details')
    expect(details.y).toBe(duration.y)
    expect(details.x - (duration.x + duration.width)).toBeLessThan(32)
    await activity.click()
    await expect(activity.getByText('Hide activity')).toBeVisible()
    await expect(activity).toHaveCSS('border-width', '0px')
    await expect(activity).toHaveCSS('background-color', fill)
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
      await setup(context, page, info, [])
      await page.emulateMedia({
        reducedMotion: reduceMotion === 'system' ? 'reduce' : 'no-preference',
      })
      await page.goto('/home')
      if (reduceMotion === 'app') {
        await page.waitForFunction(() =>
          window.app?.settings.actor.getSnapshot().matches('idle')
        )
        await page.evaluate(() => {
          window.app.settings.actor.send({
            type: 'set.app.reduceMotion',
            data: { level: 'user', value: true },
          })
        })
        await expect(page.locator('html')).toHaveAttribute(
          'data-reduce-motion',
          ''
        )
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

import { expect, test } from '@e2e/playwright/base-test'
import {
  PLAYWRIGHT_STORAGE_SCOPE_KEY,
  PLAYWRIGHT_TEST_SCOPE_KEY,
  setup,
} from '@e2e/playwright/lib/appSetup'
import { mockCloudStorage } from '@e2e/playwright/lib/cloudStorageFixture'
import { PROJECT_SHELL_FEATURE } from '@src/lib/projectSession/next/feature'
import { isRecord } from '@src/lib/utils'
import { decode } from '@msgpack/msgpack'
import type { WebSocketRoute } from '@playwright/test'
import { randomUUID } from 'node:crypto'

test(
  'Zookeeper applies personal instructions on the wire and opens a compatible Area with chat Undo',
  { tag: ['@web', '@zookeeper'] },
  async ({ page, context }, info) => {
    await mockCloudStorage(context)
    const prompts: string[] = []
    const replies = new Map<string, Record<string, unknown>>()
    let peer: WebSocketRoute | undefined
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
        if (message.type === 'user' && typeof message.content === 'string') {
          peer = socket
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
    expect(prompts[0]).toContain('Use blue fasteners.')
    expect(prompts[0]).toContain('"workspace":{"active":"home.preview"')
    expect(prompts[0]).not.toContain('revealLine')
    const chat = page.getByTestId('zookeeper-conversation-scroll')
    await expect(chat).toContainText('Show me the project files')
    await expect(chat).not.toContainText('blue fasteners')
    const initial = (await command('workspaces.inspect'))?.result
    if (!isRecord(initial)) throw new Error('No Home snapshot')
    const viewer = page.getByRole('region', { name: 'Modeling', exact: true })
    await expect(viewer).toHaveCount(0)
    expect(JSON.stringify(initial.layout)).not.toContain('kcl.modeling')
    expect(initial.areas).toContainEqual(
      expect.objectContaining({ areaId: 'kcl.modeling' })
    )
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
    peer?.send(JSON.stringify({ end_of_stream: { whole_response: 'Done' } }))
    await prompt.fill('What do you see?')
    await page.getByRole('button', { name: 'Send', exact: true }).click()
    await expect.poll(() => prompts.length).toBe(2)
    expect(prompts[1]).not.toContain('blue fasteners')
    expect(prompts[1]).toContain('"mode":"default"')
    await expect(viewer).toHaveCount(0)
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
    expect(prompts[2]).toContain(proposal.text)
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

test(
  'a new project starts in chat even after previewing another project on Home',
  { tag: ['@web', '@zookeeper'] },
  async ({ page, context }, info) => {
    await mockCloudStorage(context)
    await page.routeWebSocket('**/ws/ml/copilot**', (socket) => {
      socket.onMessage((frame) => {
        if (typeof frame === 'string' && JSON.parse(frame).type === 'headers') {
          socket.send(
            JSON.stringify({
              conversation_id: { conversation_id: randomUUID() },
            })
          )
        }
      })
    })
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

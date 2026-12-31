import { ok } from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { expect, test } from '@e2e/playwright/base-test'
import { setup } from '@e2e/playwright/lib/appSetup'
import { mockCloudStorage } from '@e2e/playwright/lib/cloudStorageFixture'
import { decode } from '@msgpack/msgpack'
import { isRecord } from '@src/lib/utils'

test(
  'Codex plays in Playground and only approved KCL work reaches Zoo',
  { tag: ['@web', '@zookeeper'] },
  async ({ page, context }, info) => {
    await page.setViewportSize({ width: 1480, height: 860 })
    const { project } = await mockCloudStorage(context)
    const zoo: string[] = []
    const turns: unknown[] = []
    let signedIn = false
    await page.routeWebSocket('**/ws/ml/copilot**', (socket) => {
      socket.onMessage((frame) => {
        const message: unknown =
          typeof frame === 'string' ? JSON.parse(frame) : decode(frame)
        if (!isRecord(message)) {
          return
        }
        if (message.type === 'headers') {
          socket.send(
            JSON.stringify({
              conversation_id: { conversation_id: randomUUID() },
            })
          )
        }
        if (message.type === 'user') {
          zoo.push(JSON.stringify(message))
          socket.send(
            JSON.stringify({ end_of_stream: { whole_response: 'Done.' } })
          )
        }
      })
    })
    await page.route('**/__zoo_playground/codex', async (route) => {
      const request = route.request().postDataJSON()
      if (request.type === 'login' || request.type === 'status') {
        if (request.type === 'login') {
          signedIn = true
        }
        await route.fulfill({
          json: { ok: true, type: 'status', signedIn },
        })
        return
      }
      turns.push(request)
      await route.fulfill({
        json: {
          ok: true,
          type: 'turn',
          decision: {
            action: request.prompt.includes('KCL') ? 'generate' : 'buildTest',
            kind: 'ramp',
            paint: 'blue',
            power: 90,
            say: 'Let’s try it.',
          },
        },
      })
    })
    await setup(context, page, info, [], { useDefaultWorkspace: true })
    await page.goto(`/project/${project.id}`, { waitUntil: 'domcontentloaded' })
    const picker = page.getByRole('combobox', {
      name: 'Workspace',
      exact: true,
    })
    await picker.waitFor({ timeout: 50000 })
    const modeling = page.getByTestId('area-kcl.modeling')
    await modeling.getByRole('combobox', { name: 'Area type' }).click()
    await page
      .getByRole('group', { name: 'Design', exact: true })
      .getByRole('option', { name: 'Play', exact: true })
      .click()
    const play = page.getByTestId('area-playground')
    const demo = play.getByRole('button', { name: 'Try Pinewater demo' })
    const game = page.getByRole('application', { name: 'Zoo Playground' })
    const canvas = game.locator('canvas[data-playground-looking]')
    await expect(demo).toBeVisible({ timeout: 20000 })
    await expect(canvas).toHaveCount(0)
    await demo.click()
    await expect(canvas).toBeVisible({ timeout: 20000 })
    await expect(game.getByRole('button', { name: 'Build' })).toHaveCount(0)
    const connection = game.getByRole('button', {
      name: 'Zookeeper connection',
    })
    await expect(connection).toHaveAttribute('title', /Sign in/)
    await connection.click()
    await game.getByRole('button', { name: 'Sign in with ChatGPT' }).click()
    await expect(connection).toHaveAttribute('title', /Codex/)
    expect(signedIn).toBe(true)
    const chat = game.getByRole('region', { name: 'Zookeeper chat' })
    const prompt = chat.getByRole('textbox', {
      name: 'Ask Zookeeper with Codex',
    })
    await expect(prompt).toBeHidden()
    const viewport = await canvas.boundingBox()
    ok(viewport)
    await canvas.press('Tab')
    await expect(prompt).toBeFocused()
    await expect(prompt).toHaveAttribute('data-playground-chat', '')
    await expect(prompt).toHaveAttribute('placeholder', 'Message Zookeeper…')
    expect(await canvas.boundingBox()).toEqual(viewport)
    const composer = await prompt.boundingBox()
    ok(composer)
    expect(composer.x).toBeGreaterThanOrEqual(viewport.x)
    expect(composer.x + composer.width).toBeLessThanOrEqual(
      viewport.x + viewport.width
    )
    expect(composer.y).toBeGreaterThan(viewport.y + viewport.height / 2)
    expect(composer.y + composer.height).toBeLessThanOrEqual(
      viewport.y + viewport.height
    )
    await prompt.fill('Draft')
    await prompt.press('Tab')
    await expect(prompt).toBeHidden()
    await expect(chat).toBeHidden()
    await expect(canvas).toBeFocused()
    expect(await canvas.boundingBox()).toEqual(viewport)
    await page.keyboard.press('Tab')
    await expect(prompt).toBeFocused()
    await expect(prompt).toHaveValue('Draft')
    const ask = async (text: string) => {
      await prompt.fill(text)
      await prompt.press('Enter')
    }
    await ask('I want a blue jump, go first!')
    await expect(game.getByText(/car jumped/)).toBeVisible({ timeout: 30000 })
    await game.getByRole('button', { name: 'Close chat', exact: true }).click()
    await expect(game.getByRole('log')).toBeHidden()
    await game.getByRole('button', { name: 'Open Zookeeper chat' }).click()
    await expect(game.getByRole('log')).toContainText('I want a blue jump')
    const cad = 'Generate KCL for a bracket'
    await ask(cad)
    const send = game.getByRole('button', { name: 'Send to Zoo', exact: true })
    await expect(send).toBeVisible()
    expect(turns[1]).toMatchObject({
      scene: {
        selected: 'ramp',
        objects: [{ kind: 'ramp', color: 'blue' }],
        results: { zookeeper: expect.stringContaining('jumped') },
      },
    })
    await game.getByRole('button', { name: 'Cancel', exact: true }).click()
    await expect(send).toBeHidden()
    await ask(cad)
    await expect(send).toBeVisible()
    expect(zoo).toEqual([])
    await send.click()
    await expect.poll(() => zoo.length, { timeout: 15000 }).toBe(1)
    expect(zoo[0]).toContain(cad)
    expect(zoo[0]).not.toContain('blue jump')
    const areaPicker = play.getByRole('combobox', { name: 'Area type' })
    await areaPicker.fill('Modeling')
    await areaPicker.press('Enter')
    await expect(modeling).toBeVisible()
    await expect(play).toHaveCount(0)
    await picker.click()
    await page.getByRole('option', { name: 'Play', exact: true }).click()
    await expect(demo).toBeVisible()
  }
)

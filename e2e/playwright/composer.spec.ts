import { expect, test } from '@e2e/playwright/base-test'
import { setup } from '@e2e/playwright/lib/appSetup'
import { mockCloudStorage } from '@e2e/playwright/lib/cloudStorageFixture'
import { PROJECT_SHELL_FEATURE } from '@src/lib/projectSession/next/feature'
import { randomUUID } from 'node:crypto'

test.beforeEach(async ({ context, page }, info) => {
  await mockCloudStorage(context)
  await page.routeWebSocket('**/ws/ml/copilot**', (socket) => {
    socket.onMessage((frame) => {
      if (typeof frame === 'string' && JSON.parse(frame).type === 'headers') {
        socket.send(
          JSON.stringify({ conversation_id: { conversation_id: randomUUID() } })
        )
      }
    })
  })
  await setup(context, page, info, [PROJECT_SHELL_FEATURE])
  await page.goto('/home')
  await page.getByRole('textbox', { name: 'Ask Zookeeper' }).waitFor()
})

test(
  'Reduce motion shows the entire composer immediately and stays on after reload',
  { tag: ['@web', '@zookeeper'] },
  async ({ page }) => {
    const settings = page.getByTestId('settings-link')
    const toggle = page.getByTestId('reduceMotion').getByRole('checkbox')
    const close = page
      .getByRole('dialog')
      .getByRole('button', { name: 'close' })
    const logo = page.getByRole('img', { name: 'Zoo', exact: true })
    const artwork = () => logo.locator('svg:visible').getAttribute('viewBox')
    const staticLogo = await artwork()
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    const prompt = page.getByRole('textbox', { name: 'Ask Zookeeper' })
    const send = page.getByRole('button', { name: 'Send', exact: true })
    await settings.click()
    await expect(toggle).not.toBeChecked()
    await toggle.press('Space')
    await expect(toggle).toBeChecked()
    await close.click()
    await expect(toggle).toBeHidden()

    const expectStillComposer = async () => {
      await expect(prompt).toBeVisible()
      expect(await artwork()).toBe(staticLogo)
      expect(await send.isVisible()).toBe(true)
      expect(
        await page.getByRole('button', { name: 'Attach files' }).isVisible()
      ).toBe(true)
      await prompt.focus()
      expect(
        await prompt.evaluate(
          (field) =>
            field.closest('section')?.getAnimations({ subtree: true }).length
        )
      ).toBe(0)
    }
    await expectStillComposer()
    await page.addInitScript(() => {
      function checkFirstFrame() {
        const send = document.querySelector('[aria-label="Send"]')
        if (!send) return requestAnimationFrame(checkFirstFrame)
        sessionStorage.setItem(
          'composer-send-visible-on-first-frame',
          String(
            send.checkVisibility({
              checkOpacity: true,
              checkVisibilityCSS: true,
            })
          )
        )
      }
      requestAnimationFrame(checkFirstFrame)
    })
    await page.reload()
    await expectStillComposer()
    await expect
      .poll(() =>
        page.evaluate(() =>
          sessionStorage.getItem('composer-send-visible-on-first-frame')
        )
      )
      .toBe('true')
    await settings.click()
    await expect(toggle).toBeChecked()
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await toggle.press('Space')
    await expect(toggle).not.toBeChecked()
    await close.click()
    await expectStillComposer()
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await expect.poll(artwork).not.toBe(staticLogo)
  }
)

test(
  'the Zoo mark draws in place and returns to the static logo with reduced motion',
  { tag: ['@web', '@zookeeper'] },
  async ({ page }) => {
    const logo = page.getByRole('img', { name: 'Zoo', exact: true })
    const prompt = page.getByRole('textbox', { name: 'Ask Zookeeper' })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await expect(logo).toBeVisible()
    const position = await prompt.boundingBox()
    const artwork = () =>
      logo
        .locator('path:visible')
        .evaluateAll((paths) =>
          paths.map((path) => path.getBoundingClientRect().width)
        )
    await expect(logo.locator('path:visible').first()).toBeVisible()
    const still = await artwork()

    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await expect.poll(artwork).not.toEqual(still)
    const firstFrame = await artwork()
    await expect.poll(artwork).not.toEqual(firstFrame)
    expect(await prompt.boundingBox()).toEqual(position)

    await page.emulateMedia({ reducedMotion: 'reduce' })
    await expect.poll(artwork).toEqual(still)
    expect(await prompt.boundingBox()).toEqual(position)
  }
)

test(
  'Home draws Zoo before revealing the prompt, tools and highlighted Send',
  { tag: ['@web', '@zookeeper'] },
  async ({ page }) => {
    const prompt = page.getByRole('textbox', { name: 'Ask Zookeeper' })
    const attach = page.getByTestId('ml-ephant-attachments-button')
    const send = page.getByTestId('ml-ephant-conversation-input-button')
    const logo = page.getByRole('img', { name: 'Zoo', exact: true })
    // The shared setup starts with reduced motion.
    await expect(attach).toBeVisible()
    await expect(send).toBeVisible()
    const background = () =>
      send.evaluate((button) => getComputedStyle(button).backgroundColor)
    const idle = await background()
    await prompt.fill('Design a small hinge')
    const ready = await background()
    expect(ready).not.toBe(idle)
    await prompt.clear()
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await page.reload({ waitUntil: 'domcontentloaded' })
    const promptVisible = () =>
      prompt.evaluate((field) => field.checkVisibility({ checkOpacity: true }))
    await expect
      .poll(() => logo.locator('path:visible').count(), {
        intervals: [50],
        timeout: 20_000,
      })
      .toBeGreaterThan(0)
    expect(await promptVisible()).toBe(false)
    await expect.poll(promptVisible, { intervals: [50] }).toBe(true)
    await expect(
      page.getByRole('button', { name: 'Choose project' })
    ).toBeHidden()
    await expect(attach).toBeAttached()
    await expect(attach).toBeHidden()
    await prompt.fill('Design a small hinge')
    await expect.poll(() => attach.isVisible(), { intervals: [100] }).toBe(true)
    await expect(send).toBeHidden()
    await expect(prompt).toHaveValue('Design a small hinge')
    await prompt.clear()
    await expect.poll(() => send.isVisible(), { intervals: [100] }).toBe(true)
    expect(await background()).toBe(ready)
    const artwork = () =>
      logo
        .locator('path:visible')
        .evaluateAll((paths) =>
          paths.map((path) => path.getBoundingClientRect().toJSON())
        )
    const atReveal = await artwork()
    expect(atReveal.length).toBeGreaterThan(0)
    await expect.poll(artwork).not.toEqual(atReveal)
    await expect(send).toHaveCSS('background-color', idle)
  }
)

test(
  'New project asks for a title before sending and preserves the draft on cancel',
  { tag: ['@web', '@zookeeper'] },
  async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const project = page.getByRole('combobox', { name: 'Project', exact: true })
    const prompt = page.getByRole('textbox', { name: 'Ask Zookeeper' })
    const send = page.getByRole('button', { name: 'Send', exact: true })
    const title = page.getByTestId('cmd-bar-arg-value')
    await prompt.fill('Design a bracket with two holes')
    await send.click()
    await expect(page.getByTestId('cmd-bar-arg-name')).toContainText('Title')
    await expect(title).toHaveValue('')
    await expect(project).toHaveValue('New project')
    await title.fill('Discard this title')
    await title.press('Escape')
    await expect(title).toBeHidden()
    await expect(project).toHaveValue('New project')
    await expect(prompt).toHaveValue('Design a bracket with two holes')
    const promptPosition = await prompt.boundingBox()
    await send.click()
    await expect(title).toHaveValue('')
    await title.fill('Shelf bracket')
    await page.getByTestId('arg-name-units').click()
    await page.getByRole('option', { name: /^Inches/ }).click()
    await expect(title).toHaveValue('Shelf bracket')
    const creation = Promise.withResolvers<undefined>()
    await page.route('**/user/projects', async (route) => {
      if (route.request().method() === 'POST') await creation.promise
      await route.fallback()
    })
    const logo = page.getByRole('img', { name: 'Zoo', exact: true })
    const activity = page.getByRole('region', { name: 'Zookeeper activity' })
    try {
      await expect(logo).toBeVisible()
      await title.press('Enter')
      await expect(activity.getByRole('status')).toHaveText('Creating project…')
      await expect(logo).toBeHidden()
      expect(await prompt.boundingBox()).toEqual(promptPosition)
    } finally {
      creation.resolve(undefined)
    }
    await expect(project).toHaveValue('Shelf bracket')
    await expect(page).toHaveURL(/workspace=home\.preview/)
    await expect(prompt).toHaveValue('')
    await page.getByRole('button', { name: 'New chat', exact: true }).click()
    await expect(project).toHaveValue('New project')
    await expect(logo).toBeVisible()
  }
)

test(
  'New chat in Recent Chats returns to New project and leaves the project draft behind',
  { tag: ['@web', '@zookeeper'] },
  async ({ page }) => {
    const project = page.getByRole('combobox', { name: 'Project', exact: true })
    const prompt = page.getByRole('textbox', { name: 'Ask Zookeeper' })
    await project.click()
    await page.getByRole('option', { name: 'Cloud memory model' }).click()
    await expect(project).toHaveValue('Cloud memory model')
    await prompt.fill('Make a bracket')
    await page.getByRole('button', { name: 'Expand Recent Chats' }).click()
    const recent = page.getByRole('region', { name: 'Recent Chats' })
    const newChat = recent.getByRole('button', {
      name: 'New chat in a new project',
    })
    await expect(newChat).toHaveText('New chat')
    const draft = recent.getByRole('button', {
      name: /Cloud memory model.*Make a bracket/,
    })
    await expect(draft).toBeVisible()
    const search = await recent.getByRole('searchbox').boundingBox()
    const action = await newChat.boundingBox()
    const firstChat = await draft.boundingBox()
    if (!search || !action || !firstChat)
      throw new Error('Expected Recent Chats')
    expect(action.y).toBeGreaterThanOrEqual(search.y + search.height)
    expect(action.y + action.height).toBeLessThanOrEqual(firstChat.y)
    await newChat.click()
    await expect(project).toHaveValue('New project')
    await expect(prompt).toHaveValue('')
    await expect(prompt).toBeFocused()
    await prompt.fill('Build a table')
    await draft.click()
    await expect(prompt).toHaveValue('Make a bracket')
    await newChat.click()
    await expect(project).toHaveValue('New project')
    await expect(prompt).toHaveValue('Build a table')
  }
)

test(
  'Home keeps the picker after sending and Modeling locks the active project',
  { tag: ['@web', '@zookeeper'] },
  async ({ page }) => {
    const project = page.getByRole('combobox', { name: 'Project', exact: true })
    const prompt = page.getByRole('textbox', { name: 'Ask Zookeeper' })
    await project.click()
    await page.getByRole('option', { name: 'Cloud memory model' }).click()
    await expect(project).toHaveValue('Cloud memory model')
    await prompt.fill('Design a base plate')
    await page.getByRole('button', { name: 'Send', exact: true }).click()
    await expect(prompt).toHaveValue('')
    await expect(project).toHaveValue('Cloud memory model')
    await project.click()
    await expect(
      page.getByRole('option', { name: 'New project' })
    ).toBeVisible()
    await project.press('Escape')
    await page.getByRole('combobox', { name: 'Workspace', exact: true }).click()
    await page.getByRole('option', { name: 'Modeling', exact: true }).click()
    await expect(page.getByLabel('Project locked')).toBeVisible()
    await expect(project).toBeHidden()
    await page.getByRole('button', { name: 'New chat', exact: true }).click()
    await expect(page.getByLabel('Project locked')).toBeVisible()
    await page
      .getByRole('button', { name: 'New chat in a new project' })
      .click()
    await expect(project).toHaveValue('New project')
    await expect(prompt).toBeFocused()
  }
)

test(
  'New chat sits beside the project picker and focuses the draft',
  { tag: ['@web', '@zookeeper'] },
  async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const prompt = page.getByRole('textbox', { name: 'Ask Zookeeper' })
    const newChat = page.getByRole('button', { name: 'New chat', exact: true })
    const project = page.getByRole('button', { name: 'Choose project' })
    await prompt.fill('Design a bracket')
    await expect(newChat).toHaveText('New')
    await expect(newChat.locator('svg')).toBeVisible()
    for (const width of [1280, 360, 300]) {
      await page.setViewportSize({ width, height: 760 })
      await expect(newChat).toBeInViewport({ ratio: 1 })
      const button = await newChat.boundingBox()
      const picker = await project.boundingBox()
      if (!button || !picker) throw new Error('Expected both project controls')
      expect(button.y + button.height / 2).toBeCloseTo(
        picker.y + picker.height / 2
      )
      const gap = button.x - (picker.x + picker.width)
      expect(gap).toBeGreaterThanOrEqual(0)
      expect(gap).toBeLessThanOrEqual(8)
      const attach = await page
        .getByRole('button', { name: 'Attach files' })
        .boundingBox()
      if (!attach) throw new Error('Expected an attachment button')
      expect(
        button.x + button.width <= attach.x ||
          button.y + button.height <= attach.y
      ).toBe(true)
    }
    await newChat.click()
    await expect(prompt).toBeFocused()
    await expect(prompt).toHaveValue('Design a bracket')
  }
)

test(
  'a focused prompt fits two lines, grows for the third and scrolls for the fourth',
  { tag: ['@web', '@zookeeper'] },
  async ({ page }) => {
    const prompt = page.getByRole('textbox', { name: 'Ask Zookeeper' })
    const size = () =>
      prompt.evaluate((field) => {
        const style = getComputedStyle(field)
        const padding =
          parseFloat(style.paddingTop) + parseFloat(style.paddingBottom)
        return {
          lines: (field.clientHeight - padding) / parseFloat(style.lineHeight),
          scrolls: field.scrollHeight > field.clientHeight,
        }
      })
    await prompt.focus()
    expect(await size()).toEqual({ lines: 2, scrolls: false })
    await prompt.fill('one\ntwo')
    expect(await size()).toEqual({ lines: 2, scrolls: false })
    await prompt.fill('one\ntwo\nthree')
    expect(await size()).toEqual({ lines: 3, scrolls: false })
    await prompt.fill('one\ntwo\nthree\nfour')
    expect(await size()).toEqual({ lines: 3, scrolls: true })
    await prompt.clear()
    expect(await size()).toEqual({ lines: 2, scrolls: false })
    await page.setViewportSize({ width: 360, height: 760 })
    await prompt.fill('one\ntwo\nthree\nfour')
    expect(await size()).toEqual({ lines: 4, scrolls: false })
  }
)

test(
  'the composer grows smoothly on focus and respects reduced motion',
  { tag: ['@web', '@zookeeper'] },
  async ({ page }) => {
    const prompt = page.getByRole('textbox', { name: 'Ask Zookeeper' })
    const send = page.getByRole('button', { name: 'Send', exact: true })
    await expect(prompt).toBeVisible()
    await expect(send).toBeVisible()
    const samplePositions = () =>
      page.evaluate(async () => {
        const field = document.querySelector<HTMLTextAreaElement>(
          'textarea[data-zookeeper-composer]'
        )
        const button = document.querySelector('button[aria-label="Send"]')
        if (!field || !button) throw new Error('Expected a visible composer')
        const positions = new Set([button.getBoundingClientRect().top])
        field.focus()
        const start = performance.now()
        do {
          await new Promise(requestAnimationFrame)
          positions.add(button.getBoundingClientRect().top)
        } while (performance.now() - start < 300)
        return positions.size
      })
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    expect(await samplePositions()).toBeGreaterThan(2)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await prompt.blur()
    expect(await samplePositions()).toBe(2)
  }
)

test(
  'Home shows command completions below the composer without moving it',
  { tag: ['@web', '@zookeeper'] },
  async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const prompt = page.getByRole('textbox', { name: 'Ask Zookeeper' })
    const list = page.getByRole('listbox', { name: 'Command completions' })
    const send = page.getByRole('button', { name: 'Send', exact: true })
    const project = page.getByRole('button', { name: 'Choose project' })

    await prompt.focus()
    const before = await prompt.boundingBox()
    expect((await project.boundingBox())?.x).toBe(before?.x)
    await prompt.press('n')
    expect(await prompt.boundingBox()).toEqual(before)
    await prompt.press('e')
    await expect(list.getByRole('option', { name: 'New Tab' })).toBeVisible()
    expect(await prompt.boundingBox()).toEqual(before)
    const bottom = await send.evaluate(
      (button) => button.getBoundingClientRect().bottom
    )
    expect(
      await list.evaluate((menu) => menu.getBoundingClientRect().top)
    ).toBeGreaterThanOrEqual(bottom)

    await prompt.press('Escape')
    await expect(list).toBeHidden()
    await expect(prompt).toHaveValue('ne')
    expect(await prompt.boundingBox()).toEqual(before)

    await page.getByRole('button', { name: 'Expand Recent Chats' }).click()
    await expect(page.getByRole('img', { name: 'Unsent draft' })).toBeVisible()
  }
)

test(
  'completions and the command dialog open above a prompt near the bottom of the window',
  { tag: ['@web', '@zookeeper'] },
  async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.setViewportSize({ width: 1280, height: 440 })
    const prompt = page.getByRole('textbox', { name: 'Ask Zookeeper' })
    const list = page.getByRole('listbox', { name: 'Command completions' })
    const panel = page.getByTestId('command-bar')
    await prompt.fill('create project')
    await expect(list).toBeVisible()
    const top = await prompt.evaluate((el) => el.getBoundingClientRect().top)
    const edge = await list.evaluate((el) => el.getBoundingClientRect().bottom)
    expect(edge).toBeLessThanOrEqual(top)

    await list.getByRole('option', { name: /Create project/ }).click()
    await expect(panel).toBeVisible()
    await expect(panel).toBeInViewport({ ratio: 1 })
    expect(
      await panel.evaluate((el) => el.getBoundingClientRect().bottom)
    ).toBe(edge)

    await page.setViewportSize({ width: 1280, height: 800 })
    const send = page.getByRole('button', { name: 'Send', exact: true })
    const bottom = await send.evaluate(
      (el) => el.getBoundingClientRect().bottom
    )
    await expect
      .poll(() => panel.evaluate((el) => el.getBoundingClientRect().top))
      .toBeGreaterThanOrEqual(bottom)
  }
)

test(
  'a command opens with an empty prompt and restores the draft on cancel',
  { tag: ['@web', '@zookeeper'] },
  async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const prompt = page.getByRole('textbox', { name: 'Ask Zookeeper' })
    const list = page.getByRole('listbox', { name: 'Command completions' })
    const panel = page.getByTestId('command-bar')
    await prompt.fill('create project')
    await expect(list).toBeVisible()
    const position = await list.boundingBox()
    await list.getByRole('option', { name: /Create project/ }).click()
    await expect(panel).toBeVisible()
    await expect(prompt).toHaveValue('')
    await expect(list).toBeHidden()
    expect(await panel.boundingBox()).toMatchObject({
      x: position?.x,
      y: position?.y,
      width: position?.width,
    })
    await page.keyboard.press('Escape')
    await expect(panel).toBeHidden()
    await expect(prompt).toHaveValue('create project')
    await expect(prompt).toBeFocused()
  }
)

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
      await prompt.waitFor()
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
  'Reduce motion switches off tab transitions and Area feedback without changing the system preference',
  { tag: ['@web', '@zookeeper'] },
  async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    const design = page.locator('[data-area-type="cad"]')
    const entry = design
      .getByRole('listitem')
      .filter({ hasText: 'Cloud memory model' })
    const header = design.locator('header').first()
    const picker = header.getByRole('combobox', { name: 'Area type' })
    const durations = async () => [
      await entry.evaluate((row) => getComputedStyle(row).transitionDuration),
      await header.evaluate(
        (bar) => getComputedStyle(bar, '::before').transitionDuration
      ),
      await picker
        .locator('..')
        .evaluate((field) => getComputedStyle(field).transitionDuration),
    ]
    await expect.poll(durations).toEqual(['0.14s', '0.14s, 0.14s', '0.15s'])
    async function toggleMotion() {
      await page.getByTestId('settings-link').click()
      await page
        .getByTestId('reduceMotion')
        .getByRole('checkbox')
        .press('Space')
      await page
        .getByRole('dialog')
        .getByRole('button', { name: 'close' })
        .click()
    }
    await toggleMotion()
    await expect.poll(durations).toEqual(['0s', '0s', '0s'])
    const supportsTransitions = await page.evaluate(
      () =>
        typeof document.startViewTransition === 'function' &&
        CSS.supports('selector(:active-view-transition-type(tab-next))')
    )
    const transitions = await page.evaluateHandle(() => {
      if (typeof document.startViewTransition !== 'function') return () => 0
      const original = document.startViewTransition.bind(document)
      let calls = 0
      document.startViewTransition = (options) => {
        calls++
        return original(options)
      }
      return () => calls
    })
    const newTab = page.getByRole('button', { name: 'New Home tab' })
    const tabs = page
      .getByRole('navigation', { name: 'Workspace tabs' })
      .getByRole('link')
    await newTab.click()
    await expect(tabs).toHaveCount(2)
    expect(await transitions.evaluate((read) => read())).toBe(0)
    await toggleMotion()
    await expect.poll(durations).toEqual(['0.14s', '0.14s, 0.14s', '0.15s'])
    await newTab.click()
    await expect(tabs).toHaveCount(3)
    expect(await transitions.evaluate((read) => read())).toBe(
      supportsTransitions ? 1 : 0
    )
  }
)

test(
  'Home draws Zoo, reveals the controls and settles on the elephant without moving the field',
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
    await page.getByRole('button', { name: 'Expand Recent Chats' }).click()
    await prompt.fill('Design a bracket with two holes')
    await send.click()
    await expect(page.getByTestId('cmd-bar-arg-name')).toContainText('Title')
    await expect(title).toHaveValue('')
    await expect(prompt).toBeDisabled()
    await expect(send).toBeDisabled()
    await expect(project).toHaveValue('New project')
    await title.fill('Discard this title')
    const composer = await prompt.boundingBox()
    if (!composer) throw new Error('Expected a visible composer')
    await expect
      .poll(() => page.getByTestId('command-bar').boundingBox())
      .toMatchObject({ x: composer.x, width: composer.width })
    await title.press('Escape')
    await expect(title).toBeHidden()
    await expect(prompt).toBeEditable()
    await expect(project).toHaveValue('New project')
    await expect(prompt).toHaveValue('Design a bracket with two holes')
    await expect(
      page.getByRole('button', { name: 'Collapse Manufacturing', exact: true })
    ).toBeVisible()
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
      await expect(prompt).toBeDisabled()
      await expect(project).toBeDisabled()
      await expect(send).toBeDisabled()
      await expect(logo).toBeHidden()
      expect(await prompt.boundingBox()).toEqual(promptPosition)
    } finally {
      creation.resolve(undefined)
    }
    await expect(project).toHaveValue('Shelf bracket')
    await expect(prompt).toBeEditable()
    await expect(page).toHaveURL(/workspace=home\.preview/)
    await expect(
      page.getByRole('button', { name: 'Expand Manufacturing' })
    ).toBeVisible()
    await expect(prompt).toHaveValue('')
    await page.getByRole('button', { name: 'New chat', exact: true }).click()
    await expect(project).toHaveValue('New project')
    await expect(logo).toBeVisible()
  }
)

test(
  'Recent Chats focuses the current project prompt and preserves the draft',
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
      name: 'New chat in this workspace',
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
    const filter = recent.getByRole('searchbox')
    await filter.fill('no matching entry')
    await expect(draft).toHaveCount(0)
    await filter.fill('BRACKET')
    await expect(draft).toBeVisible()
    await filter.press('Escape')
    await expect(filter).toHaveValue('')
    const url = page.url()
    await newChat.click()
    await expect(prompt).toBeFocused()
    await expect(project).toHaveValue('Cloud memory model')
    await expect(prompt).toHaveValue('Make a bracket')
    await expect(page).toHaveURL(url)
  }
)

test(
  'the chat scrollbar appears on hover or scroll without shifting messages',
  { tag: ['@web', '@zookeeper'] },
  async ({ page }) => {
    const prompt = page.getByRole('textbox', { name: 'Ask Zookeeper' })
    await prompt.fill('Design a bracket with two mounting holes. '.repeat(90))
    await page.getByRole('button', { name: 'Send', exact: true }).click()
    const title = page.getByTestId('cmd-bar-arg-value')
    await title.fill('Bracket')
    await title.press('Enter')
    const chat = page.getByTestId('zookeeper-conversation-scroll')
    await expect(chat).toBeVisible()
    await prompt.hover()
    const transparent = 'rgba(0, 0, 0, 0) rgba(0, 0, 0, 0)'
    await expect(chat).toHaveCSS('scrollbar-color', transparent)
    const width = await chat.evaluate((element) => element.clientWidth)
    await chat.hover()
    await expect(chat).not.toHaveCSS('scrollbar-color', transparent)
    expect(await chat.evaluate((element) => element.clientWidth)).toBe(width)
    await prompt.hover()
    await expect(chat).toHaveCSS('scrollbar-color', transparent)
    await chat.evaluate((element) => element.scrollTo(0, 0))
    await expect(chat).not.toHaveCSS('scrollbar-color', transparent)
    await expect(chat).toHaveCSS('scrollbar-color', transparent)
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
    await prompt.fill('Unsent reply')
    const url = page.url()
    await page
      .getByRole('button', { name: 'New chat in this workspace' })
      .click()
    await expect(prompt).toHaveValue('')
    await expect(prompt).toBeFocused()
    await expect(page).toHaveURL(url)
    await expect(page.getByLabel('Project locked')).toBeVisible()
  }
)

test(
  'the Cancel icon stays centered beside Queue at wide and narrow widths',
  { tag: ['@web', '@zookeeper'] },
  async ({ page }) => {
    await page
      .getByRole('textbox', { name: 'Ask Zookeeper' })
      .fill('Make a plate')
    await page.getByRole('button', { name: 'Send', exact: true }).click()
    const title = page.getByTestId('cmd-bar-arg-value')
    await title.fill('Plate')
    await title.press('Enter')

    const cancel = page.getByTestId('ml-ephant-conversation-cancel-button')
    const queue = page.getByRole('button', { name: 'Queue', exact: true })
    await expect(cancel).toBeVisible()
    await expect(queue).toBeEnabled()
    await expect(
      page.getByRole('textbox', { name: 'Ask Zookeeper' })
    ).toBeEditable()
    for (const width of [1280, 360]) {
      await page.setViewportSize({ width, height: 760 })
      const button = await cancel.boundingBox()
      const icon = await cancel.locator('svg').boundingBox()
      const next = await queue.boundingBox()
      if (!button || !icon || !next) throw new Error('Expected the actions')
      expect(icon.x + icon.width / 2).toBeCloseTo(
        button.x + button.width / 2,
        0
      )
      expect(icon.y + icon.height / 2).toBeCloseTo(
        button.y + button.height / 2,
        0
      )
      expect(button.y).toBeCloseTo(next.y, 0)
      expect(button.height).toBeCloseTo(next.height, 0)
    }
  }
)

test(
  'the paperclip stays above the left edge of the prompt as attachments wrap',
  { tag: ['@web', '@zookeeper'] },
  async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 760 })
    const filename = 'Early design and assembly notes.txt'
    const secondFilename = 'Dimensions and material specifications.txt'
    const attach = page.getByRole('button', { name: 'Attach files' })
    const prompt = page.getByRole('textbox', { name: 'Ask Zookeeper' })
    const initialButton = await attach.boundingBox()
    const initialInput = await prompt.boundingBox()
    if (!initialButton || !initialInput) {
      throw new Error('Expected the paperclip and prompt')
    }
    expect(initialButton.x).toBeCloseTo(initialInput.x, 0)
    expect(initialButton.y + initialButton.height).toBeLessThan(initialInput.y)

    const [chooser] = await Promise.all([
      page.waitForEvent('filechooser'),
      attach.click(),
    ])
    await chooser.setFiles(
      [filename, secondFilename].map((name) => ({
        name,
        mimeType: 'text/plain',
        buffer: Buffer.from('Design notes'),
      }))
    )
    const label = page.getByText(filename, { exact: true })
    const second = page.getByText(secondFilename, { exact: true })
    const remove = page.getByRole('button', { name: `Remove ${filename}` })
    await expect(label).toBeVisible()
    const text = await label.boundingBox()
    const icon = await remove.locator('svg').boundingBox()
    const next = await second.boundingBox()
    const input = await prompt.boundingBox()
    const button = await attach.boundingBox()
    if (!text || !icon || !next || !input || !button) {
      throw new Error('Expected both attachments and the prompt')
    }
    expect(button.x).toBeCloseTo(input.x, 0)
    expect(button.x + button.width).toBeLessThan(text.x)
    expect(next.y).toBeGreaterThanOrEqual(text.y + text.height)
    expect(next.y + next.height).toBeLessThanOrEqual(input.y)
    expect(icon.y + icon.height / 2).toBeCloseTo(text.y + text.height / 2, 0)
    await remove.click()
    await expect(label).toBeHidden()
    await expect(second).toBeVisible()
  }
)

test(
  'the Zoo logo slides up to make room for attachments',
  { tag: ['@web', '@zookeeper'] },
  async ({ page }) => {
    const logo = page.getByRole('img', { name: 'Zoo', exact: true })
    await expect(logo).toBeVisible()

    const addAttachment = () =>
      logo.evaluate(async (mark) => {
        const fileInput =
          document.querySelector<HTMLInputElement>('input[type="file"]')
        if (!fileInput) throw new Error('Expected the Compose attachment input')
        const start = mark.getBoundingClientRect().top
        const files = new DataTransfer()
        files.items.add(
          new File(['Notes'], 'Notes.txt', { type: 'text/plain' })
        )
        fileInput.files = files.files
        fileInput.dispatchEvent(new Event('change', { bubbles: true }))

        const positions: number[] = []
        const sampleUntil = performance.now() + 420
        do {
          await new Promise(requestAnimationFrame)
          positions.push(mark.getBoundingClientRect().top)
        } while (performance.now() < sampleUntil)
        const end = mark.getBoundingClientRect().top
        return {
          movedUp: end < start - 1,
          slid: positions.some((y) => y < start - 0.5 && y > end + 0.5),
        }
      })

    await page.emulateMedia({ reducedMotion: 'no-preference' })
    expect(await addAttachment()).toEqual({ movedUp: true, slid: true })
    await expect(page.getByText('Notes.txt', { exact: true })).toBeVisible()

    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.getByRole('button', { name: 'Remove Notes.txt' }).click()
    expect(await addAttachment()).toEqual({ movedUp: true, slid: false })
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
          attach.y + attach.height <= button.y ||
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
  'prompt focus sweeps once, then pulses and fades without changing the field',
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
    const before = await send.boundingBox()
    const field = page
      .locator('[data-zookeeper-prompt]')
      .filter({ has: prompt })
    const outline = field.getByTestId('zookeeper-prompt-outline')
    const background = await field.evaluate(
      (el) => getComputedStyle(el).backgroundColor
    )
    const sweep = () =>
      outline.locator('rect').evaluate((el) => el.getAnimations().length)
    const expectSettled = async () => {
      await expect(outline).toHaveCSS('opacity', '0')
      await expect(prompt).toBeFocused()
      await expect(field).toHaveCSS('background-color', background)
      expect(await send.boundingBox()).toEqual(before)
    }

    await prompt.focus()
    await expect.poll(sweep).toBeGreaterThan(0)
    await expect(outline).toHaveCSS('opacity', '1')
    await expectSettled()

    for (let i = 0; i < 2; i++) {
      await prompt.blur()
      await prompt.focus()
      expect(await sweep()).toBe(0)
      await expect(outline).not.toHaveCSS('opacity', '0')
      await expectSettled()
    }
  }
)
test(
  'Home keeps Design, Manufacturing and Interface below the chat and preview',
  { tag: ['@web', '@zookeeper'] },
  async ({ page }) => {
    const bounds = async (id: string) => {
      const pane = page.locator('[data-area-type="' + id + '"]')
      await expect(pane).toBeVisible()
      const box = await pane.boundingBox()
      if (!box) throw new Error('Missing Area ' + id)
      return box
    }
    const tools = () =>
      Promise.all(['cad', 'manufacturing', 'interface'].map(bounds))
    const before = await tools()
    const project = page.getByRole('combobox', { name: 'Project', exact: true })
    await project.click()
    await page.getByRole('option', { name: 'Cloud memory model' }).click()
    await expect(project).toHaveValue('Cloud memory model')
    const chat = await bounds('ttc')
    const viewer = await bounds('kcl.modeling')
    expect(viewer.x).toBeGreaterThanOrEqual(chat.x + chat.width)
    for (const [index, box] of (await tools()).entries()) {
      expect(box.y).toBeGreaterThanOrEqual(viewer.y + viewer.height)
      expect(box.x).toBeCloseTo(before[index].x, 0)
      expect(box.width).toBeCloseTo(before[index].width, 0)
    }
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
    await page.getByRole('button', { name: 'Expand Recent Chats' }).click()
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

    await page.keyboard.press('Escape')
    await expect(panel).toBeHidden()
    await prompt.fill('Design a bracket with two holes')
    const send = page.getByRole('button', { name: 'Send', exact: true })
    await send.click()
    await expect(page.getByTestId('cmd-bar-arg-value')).toBeVisible()
    expect(
      await panel.evaluate((el) => el.getBoundingClientRect().bottom)
    ).toBe(edge)

    await page.setViewportSize({ width: 1280, height: 800 })
    const bottom = await send.evaluate(
      (el) => el.getBoundingClientRect().bottom
    )
    await expect
      .poll(() => panel.evaluate((el) => el.getBoundingClientRect().top))
      .toBeGreaterThanOrEqual(bottom)
  }
)

test(
  'a command replaces its completions in a split workspace and restores the draft on cancel',
  { tag: ['@web', '@zookeeper'] },
  async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.getByRole('button', { name: 'Expand Recent Chats' }).click()
    const prompt = page.getByRole('textbox', { name: 'Ask Zookeeper' })
    const list = page.getByRole('listbox', { name: 'Command completions' })
    const panel = page.getByTestId('command-bar')
    await prompt.fill('create project')
    await expect(list).toBeVisible()
    const suggestions = await list.boundingBox()
    await list.getByRole('option', { name: /Create project/ }).click()
    await expect(panel).toBeVisible()
    await expect(prompt).toHaveValue('')
    await expect(prompt).toBeDisabled()
    await expect(
      page.getByRole('button', { name: 'Attach files' })
    ).toBeDisabled()
    await expect(list).toBeHidden()
    if (!suggestions) throw new Error('Expected command completions')
    expect(await panel.boundingBox()).toMatchObject({
      x: suggestions.x,
      y: suggestions.y,
      width: suggestions.width,
    })
    const cancel = panel.getByRole('button', { name: 'Cancel command' })
    const heading = await panel.getByTestId('command-name').boundingBox()
    const closeIcon = await cancel.locator('svg').boundingBox()
    if (!heading || !closeIcon) throw new Error('Expected the command header')
    expect(
      Math.abs(
        heading.y + heading.height / 2 - closeIcon.y - closeIcon.height / 2
      )
    ).toBeLessThanOrEqual(1)

    await page.setViewportSize({ width: 360, height: 760 })
    await expect(panel).toBeInViewport({ ratio: 1 })
    const resized = await prompt.boundingBox()
    if (!resized) throw new Error('Expected a visible composer after resize')
    await expect
      .poll(() => panel.boundingBox())
      .toMatchObject({
        x: resized.x,
        width: resized.width,
      })
    await cancel.click()
    await expect(panel).toBeHidden()
    await expect(prompt).toBeEditable()
    await expect(prompt).toHaveValue('create project')
    await expect(prompt).toBeFocused()
  }
)

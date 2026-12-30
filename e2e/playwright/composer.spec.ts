import { expectWorkspaceVisit } from '@e2e/playwright/lib/appTestUtils'
import type { Page } from '@playwright/test'
import {
  chatProjectTabAction,
  expandChats,
} from '@e2e/playwright/lib/paneSupport'
import { openUserSettings } from '@e2e/playwright/lib/settingsSupport'
import { expect, test } from '@e2e/playwright/base-test'
import { setup } from '@e2e/playwright/lib/appSetup'
import { mockCloudStorage } from '@e2e/playwright/lib/cloudStorageFixture'
import { randomUUID } from 'node:crypto'

test.beforeEach(async ({ context, page }, info) => {
  await mockCloudStorage(context)
  for (const endpoint of [
    '**/user/project-libraries**',
    '**/ml/conversations?**',
  ]) {
    await context.route(endpoint, (route) =>
      route.fulfill({ json: { items: [], next_page: null } })
    )
  }
  await context.route('**/user/org', (route) => route.fulfill({ json: [] }))
  await context.route('**/user/payment/balance**', (route) =>
    route.fulfill({ json: { balance: 0 } })
  )
  await page.routeWebSocket('**/ws/ml/copilot**', (socket) => {
    socket.onMessage((frame) => {
      if (typeof frame !== 'string') return
      const { type, command } = JSON.parse(frame)
      if (type === 'headers') {
        socket.send(
          JSON.stringify({ conversation_id: { conversation_id: randomUUID() } })
        )
      } else if (type === 'system' && command === 'cancel') {
        socket.send(
          JSON.stringify({ end_of_stream: { whole_response: 'Stopped.' } })
        )
      } else if (type === 'list_modes') {
        socket.send(
          JSON.stringify({
            modes_response: {
              default_mode: 'standard',
              modes: [
                {
                  id: 'standard',
                  label: 'Thoughtful',
                  description: 'Reason through the design.',
                  icon: 'brain',
                },
              ],
            },
          })
        )
      }
    })
  })
  await setup(context, page, info, [], {
    reload: false,
    useDefaultWorkspace: true,
  })
})

async function openHome(page: Page) {
  await page.goto('/home')
  await page.getByRole('textbox', { name: 'Ask Zookeeper' }).waitFor()
}

test(
  'Reduce motion shows the entire composer immediately and stays on after reload',
  { tag: ['@web', '@zookeeper'] },
  async ({ page }) => {
    await openHome(page)
    const toggle = page.getByTestId('reduceMotion').getByRole('checkbox')
    const close = page
      .getByRole('dialog')
      .getByRole('button', { name: 'close' })
    const intro = page.getByTestId('composer-intro')
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    const prompt = page.getByRole('textbox', { name: 'Ask Zookeeper' })
    const send = page.getByRole('button', { name: 'Send', exact: true })
    await openUserSettings(page)
    await expect(toggle).not.toBeChecked()
    await toggle.press('Space')
    await expect(toggle).toBeChecked()
    await close.click()
    await expect(toggle).toBeHidden()

    const expectStillComposer = async () => {
      await prompt.waitFor()
      await expect(intro).toHaveCount(0)
      await expect(
        page.getByRole('img', { name: 'Zookeeper', exact: true })
      ).toBeVisible()
      expect(await send.isVisible()).toBe(true)
      expect(
        await page.getByRole('button', { name: 'Attach files' }).isVisible()
      ).toBe(true)
      await prompt.focus()
      expect(
        await prompt.evaluate(
          (field) =>
            field
              .closest('[data-zookeeper-prompt]')
              ?.getAnimations({ subtree: true }).length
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
    await openUserSettings(page)
    await expect(toggle).toBeChecked()
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await toggle.press('Space')
    await expect(toggle).not.toBeChecked()
    await close.click()
    await expectStillComposer()
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await expect(intro).toHaveCount(0)
  }
)

test(
  'Reduce motion switches off tab transitions and Area feedback without changing the system preference',
  { tag: ['@web', '@zookeeper'] },
  async ({ page }) => {
    await openHome(page)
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
      await openUserSettings(page)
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
  'Home centers Zoo alone before sliding the full welcome up from below',
  { tag: ['@web', '@zookeeper'] },
  async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await openHome(page)
    const intro = page.getByTestId('composer-intro')
    const field = page.getByRole('textbox', { name: 'Ask Zookeeper' })
    const send = page.getByRole('button', { name: 'Send', exact: true })
    await expect(intro.locator('svg')).toBeVisible()
    const area = page.locator('[data-zookeeper-home="welcome"]')
    const column = area.locator('[data-zookeeper-column]')
    const bounds = await area.boundingBox()
    const logo = await intro.locator('svg').boundingBox()
    if (!bounds || !logo) throw new Error('Missing composer or logo')
    expect(logo.y + logo.height / 2).toBeCloseTo(
      bounds.y + bounds.height / 2,
      0
    )
    await expect(column).not.toBeInViewport()
    const outline = page.getByTestId('zookeeper-prompt-outline')
    await expect(outline).toBeHidden()
    // Catch the incoming column between the bottom edge and its resting place.
    await page.waitForFunction(() => {
      const home = document.querySelector('[data-zookeeper-home="welcome"]')
      const content = home?.querySelector('[data-zookeeper-column]')
      const mark = home?.querySelector('[data-testid="composer-intro"] svg')
      if (!home || !content || !mark) return false
      const pane = home.getBoundingClientRect()
      const incoming = content.getBoundingClientRect()
      return (
        mark.getBoundingClientRect().bottom <= pane.top + 1 &&
        incoming.top < pane.bottom &&
        incoming.bottom > pane.bottom
      )
    })
    await expect(intro).toHaveCount(0)
    await expect(field).not.toBeFocused()
    await expect(outline).toHaveCSS('opacity', '1')
    await expect(
      page.getByRole('img', { name: 'Zookeeper', exact: true })
    ).toBeVisible()
    await expect(
      page.getByRole('heading', {
        level: 3,
        name: 'New Simulations are available on Pro and up.',
      })
    ).toBeVisible()
    await expect(field).toHaveAttribute(
      'placeholder',
      'What would you like to design?'
    )
    await expect(send).toBeInViewport()
    await expect(field).toBeInViewport()
    await expect(
      page.getByRole('button', { name: 'Attach files' })
    ).toBeInViewport()
    await expect(outline).toBeHidden()
    await page.reload()
    await expect(field).toBeInViewport()
    await expect(intro).toHaveCount(0)
    await expect(outline).toBeHidden()
  }
)

test(
  'Short Zookeeper Areas keep Send in view when the prompt controls wrap',
  { tag: ['@web', '@browsers', '@zookeeper'] },
  async ({ page }) => {
    await page.goto('/home?workspace=design')
    const prompt = page.getByRole('textbox', { name: 'Ask Zookeeper' })
    const send = page.getByRole('button', { name: 'Send', exact: true })
    await prompt.waitFor()
    await expectWorkspaceVisit(page, 'design')
    await prompt.focus()
    await expect(
      page.getByRole('combobox', { name: 'Project', exact: true })
    ).toBeVisible()
    await expect(
      page.getByRole('button', { name: 'Reasoning effort' })
    ).toContainText('Thoughtful')
    // The default Design layout gives Zookeeper 358 x 289 and 358 x 268.
    for (const height of [806, 754]) {
      await page.setViewportSize({ width: 1510, height })
      await expect(send).toBeInViewport({ ratio: 1 })
      await expect(
        page.getByRole('button', { name: 'Dismiss announcements' })
      ).toBeInViewport({ ratio: 1 })
    }
    await prompt.fill('Draw a bracket with two holes. '.repeat(8))
    await expect(send).toBeInViewport({ ratio: 1 })
  }
)

test(
  'Narrow Home keeps the picker above the prompt and the New badge intact',
  { tag: ['@web', '@browsers', '@zookeeper'] },
  async ({ page }) => {
    await openHome(page)
    const prompt = page.getByRole('textbox', { name: 'Ask Zookeeper' })
    const project = page.getByRole('combobox', { name: 'Project', exact: true })
    const effort = page.getByRole('button', { name: 'Reasoning effort' })
    await prompt.focus()
    await expect(effort).toContainText('Thoughtful')
    await page.setViewportSize({ width: 228, height: 800 })
    await expect(effort).toHaveAccessibleDescription('Thoughtful')
    await expect(project).toHaveValue('New project')
    const badge = page
      .getByRole('heading', { name: /Simulations/ })
      .getByText('New', { exact: true })
    await expect(badge).toBeInViewport({ ratio: 1 })
    const lines = await badge.evaluate((element) => {
      const text = document.createRange()
      text.selectNodeContents(element)
      return text.getClientRects().length
    })
    expect(lines).toBe(1)
    const attach = page.getByRole('button', { name: 'Attach files' })
    const send = page.getByRole('button', { name: 'Send', exact: true })
    for (const action of [project, attach, effort, send]) {
      await expect(action).toBeInViewport({ ratio: 1 })
    }
    const picker = await project.boundingBox()
    const field = await prompt.boundingBox()
    const clip = await attach.boundingBox()
    const button = await send.boundingBox()
    if (!picker || !field || !clip || !button) {
      throw new Error('Expected visible composer controls')
    }
    expect(picker.y + picker.height).toBeLessThanOrEqual(field.y)
    expect(clip.y + clip.height).toBeGreaterThan(button.y)
    expect(clip.y).toBeLessThan(button.y + button.height)
  }
)

test(
  'Short project Areas keep Send, Queue and Cancel in view as the draft grows',
  { tag: ['@web', '@browsers', '@zookeeper'] },
  async ({ page }) => {
    await openHome(page)
    await page
      .getByRole('region', { name: 'Projects' })
      .getByText('Cloud memory model', { exact: true })
      .dblclick()
    await expect(page.getByLabel('Project locked')).toBeVisible()
    const prompt = page.getByRole('textbox', { name: 'Ask Zookeeper' })
    const send = page.getByRole('button', { name: 'Send', exact: true })
    // With Chats collapsed, the project Area is 240 x 220.
    await page.setViewportSize({ width: 1020, height: 340 })
    await expect(page.getByRole('button', { name: 'Zoodle' })).toBeInViewport({
      ratio: 1,
    })
    await expect(send).toBeInViewport({ ratio: 1 })
    await prompt.fill('Draw a bracket with two holes. '.repeat(8))
    await expect(send).toBeInViewport({ ratio: 1 })
    await send.click()
    const queue = page.getByRole('button', { name: 'Queue', exact: true })
    const cancel = page.getByTestId('ml-ephant-conversation-cancel-button')
    await expect(queue).toBeEnabled()
    await prompt.fill('Round the edges.')
    await expandChats(page)
    for (const height of [495, 400]) {
      await page.setViewportSize({ width: 840, height })
      await expect(queue).toBeInViewport({ ratio: 1 })
      await expect(cancel).toBeInViewport({ ratio: 1 })
    }
    await queue.click()
    await expect(
      page.getByRole('button', { name: 'Remove queued message 1' })
    ).toBeInViewport({ ratio: 1 })
    await expect(queue).toBeInViewport({ ratio: 1 })
    await expect(cancel).toBeInViewport({ ratio: 1 })
  }
)

test(
  'Dismissing the announcement keeps the greeting and prompt in place',
  { tag: ['@web', '@zookeeper'] },
  async ({ page }) => {
    await openHome(page)
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    const welcome = page.locator('[data-zookeeper-welcome]')
    const prompt = page.getByRole('textbox', { name: 'Ask Zookeeper' })
    const panel = page.getByRole('region', {
      name: 'New Simulations are available on Pro and up.',
    })
    await expect(panel).toBeVisible()
    const before = await welcome.boundingBox()
    const field = await prompt.boundingBox()
    if (!before || !field) throw new Error('Missing welcome or prompt')
    await panel.getByRole('button', { name: 'Dismiss announcements' }).click()
    await expect(panel).toBeHidden()
    await expect(welcome.getByRole('heading', { level: 2 })).toBeFocused()
    await expect
      .poll(async () => {
        const greeting = await welcome.boundingBox()
        return greeting && greeting.y + greeting.height / 2
      })
      .toBeCloseTo(before.y + before.height / 2, 0)
    expect((await prompt.boundingBox())?.y).toBeCloseTo(field.y, 0)
  }
)

test(
  'Typing during the intro immediately enables the controls and preserves the draft',
  { tag: ['@web', '@zookeeper'] },
  async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await openHome(page)
    const intro = page.getByTestId('composer-intro')
    await expect(intro).toBeVisible()
    const prompt = page.getByRole('textbox', { name: 'Ask Zookeeper' })
    await prompt.fill('Design a small hinge')
    await expect(intro).toHaveCount(0)
    await expect(
      page.getByRole('button', { name: 'Send', exact: true })
    ).toBeVisible()
    await expect(prompt).toHaveValue('Design a small hinge')
  }
)

test(
  'New project asks for a title before sending and preserves the draft on cancel',
  { tag: ['@web', '@zookeeper'] },
  async ({ page }) => {
    await openHome(page)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const project = page.getByRole('combobox', { name: 'Project', exact: true })
    const prompt = page.getByRole('textbox', { name: 'Ask Zookeeper' })
    const send = page.getByRole('button', { name: 'Send', exact: true })
    const title = page.getByTestId('cmd-bar-arg-value')
    await expect(
      page.getByRole('region', { name: 'Chats', exact: true })
    ).toHaveCount(0)
    await prompt.fill('Design a bracket with two holes')
    await send.click()
    await expect(page.getByTestId('cmd-bar-arg-name')).toContainText('Title')
    await expect(title).toHaveValue('')
    await expect(prompt).toBeDisabled()
    await expect(send).toBeDisabled()
    await expect(project).toHaveValue('New project')
    await title.fill('Discard this title')
    const composer = await page
      .locator('[data-zookeeper-prompt]')
      .filter({ has: prompt })
      .boundingBox()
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
    const logo = page.getByRole('img', { name: 'Zookeeper', exact: true })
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
    await expectWorkspaceVisit(page, 'home.preview')
    await expect(
      page.getByRole('button', { name: 'Expand Manufacturing' })
    ).toBeVisible()
    await expect(prompt).toHaveValue('')
    // This fixture leaves replies streaming. Stop the turn before switching projects.
    await page.getByRole('button', { name: 'Cancel', exact: true }).click()
    await expect(send).toBeVisible()
    await project.click()
    await page.getByRole('option', { name: 'New project', exact: true }).click()
    await expect(project).toHaveValue('New project')
    await expect(prompt).toHaveValue('')
    await expect(logo).toBeVisible()
  }
)

test(
  'Empty and populated Chats focus the same project prompt and preserve its draft',
  { tag: ['@web', '@zookeeper'] },
  async ({ page }) => {
    await openHome(page)
    const project = page.getByRole('combobox', { name: 'Project', exact: true })
    const prompt = page.getByRole('textbox', { name: 'Ask Zookeeper' })
    await project.click()
    await page.getByRole('option', { name: 'Cloud memory model' }).click()
    await expect(project).toHaveValue('Cloud memory model')
    const chats = await expandChats(page)
    const url = page.url()
    await expect(
      chats.getByRole('heading', { name: 'No recent chats' })
    ).toBeVisible()
    const newChat = chats.getByRole('button', { name: 'New chat', exact: true })
    const current = page.getByRole('menuitem', {
      name: /^In Cloud memory model/,
    })
    await newChat.click()
    await current.click()
    await expect(prompt).toBeFocused()
    await expect(project).toHaveValue('Cloud memory model')
    await expect(page).toHaveURL(url)
    const blank = chats.getByRole('button', {
      name: /New chat.*Cloud memory model.*Draft/,
    })
    await expect(blank).toHaveAttribute('aria-current', 'true')
    await newChat.click()
    await current.click()
    await expect(blank).toHaveCount(1)

    await prompt.fill('Make a bracket')
    await expect(newChat.locator('svg').first()).toBeVisible()
    const draft = chats.getByRole('button', {
      name: /Make a bracket.*Cloud memory model.*Draft/,
    })
    await expect(draft).toHaveAttribute('aria-current', 'true')
    await expect(blank).toHaveCount(0)
    const search = await chats.getByRole('searchbox').boundingBox()
    const action = await newChat.boundingBox()
    const firstChat = await draft.boundingBox()
    if (!search || !action || !firstChat)
      throw new Error('Expected the Chats Area')
    expect(action.y + action.height / 2).toBeCloseTo(
      search.y + search.height / 2,
      0
    )
    expect(action.x).toBeGreaterThanOrEqual(search.x + search.width)
    expect(action.y + action.height).toBeLessThanOrEqual(firstChat.y)
    const filter = chats.getByRole('searchbox')
    await filter.fill('no matching entry')
    await expect(draft).toHaveCount(0)
    await filter.fill('BRACKET')
    await expect(draft).toBeVisible()
    await filter.press('Escape')
    await expect(filter).toHaveValue('')
    await newChat.click()
    await page
      .getByRole('menuitem', { name: /^Resume draft in Cloud memory model/ })
      .click()
    await expect(prompt).toBeFocused()
    await expect(project).toHaveValue('Cloud memory model')
    await expect(prompt).toHaveValue('Make a bracket')
    await expect(page).toHaveURL(url)
  }
)

test(
  'Chats opens a new Design tab from Recent and a collapsed project group',
  { tag: ['@web', '@browsers', '@zookeeper'] },
  async ({ page }) => {
    await openHome(page)
    const project = page.getByRole('combobox', { name: 'Project', exact: true })
    await project.click()
    await page.getByRole('option', { name: 'Cloud memory model' }).click()
    await expect(project).toHaveValue('Cloud memory model')
    // Keep the live preview out of the Chats resize while testing tab navigation.
    await page
      .getByRole('button', { name: 'Collapse Modeling', exact: true })
      .click()
    const chats = await expandChats(page)
    const prompt = page.getByRole('textbox', { name: 'Ask Zookeeper' })
    await prompt.fill('Make a bracket')
    const draft = chats.getByRole('button', { name: /Make a bracket/ })
    const tabs = page.getByRole('navigation', { name: 'Workspace tabs' })
    const workspace = tabs.getByRole('combobox', { name: 'Workspace' })
    const designs = tabs.getByRole('link', {
      name: 'Cloud memory model / main.kcl',
      exact: true,
    })
    const home = tabs.getByRole('link', { name: 'Home', exact: true })

    await (await chatProjectTabAction(draft)).click()
    await expect(workspace).toHaveValue('Design')
    await expect(designs).toHaveAttribute('aria-current', 'page')
    await home.click()
    await expect(prompt).toHaveValue('Make a bracket')

    await expandChats(page)
    await chats.getByRole('button', { name: 'By project' }).click()
    const group = chats.getByRole('button', { name: /^Cloud memory model/ })
    await group.click()
    await expect(draft).toBeHidden()
    await (await chatProjectTabAction(group)).click()
    await expect(workspace).toHaveValue('Design')
    await expect(designs).toHaveCount(2)
    await expect(home).toBeVisible()
  }
)

test(
  'New chat opens a separate Design tab and creates the project after confirmation',
  { tag: ['@web', '@zookeeper'] },
  async ({ page }) => {
    await openHome(page)
    await page
      .getByRole('region', { name: 'Projects' })
      .getByText('Cloud memory model', { exact: true })
      .dblclick()
    await expect(page.getByLabel('Project locked')).toBeVisible()
    const tabs = page.getByRole('navigation', { name: 'Workspace tabs' })
    const links = tabs.getByRole('link')
    const original = tabs.getByRole('link', {
      name: 'Cloud memory model',
      exact: true,
    })
    const prompt = page.getByRole('textbox', { name: 'Ask Zookeeper' })
    const chats = page.getByRole('region', { name: 'Chats', exact: true })
    const send = page.getByRole('button', { name: 'Send', exact: true })
    await prompt.fill('Keep this draft')
    await page
      .getByRole('region', { name: 'Zookeeper', exact: true })
      .getByRole('button', { name: 'New chat', exact: true })
      .click()
    await page.getByRole('menuitem', { name: /^In a new project/ }).click()
    await expectWorkspaceVisit(page, 'design')
    await expect(links).toHaveCount(3)
    await expect(prompt).toBeFocused()
    await expect(prompt).toHaveValue('')
    await expect(
      chats.getByRole('button', { name: /New chat.*New project.*Draft/ })
    ).toHaveAttribute('aria-current', 'true')

    await prompt.fill('Design a motor mount')
    await send.click()
    const title = page.getByTestId('cmd-bar-arg-value')
    await title.press('Escape')
    await expect(title).toBeHidden()
    await expect(prompt).toHaveValue('Design a motor mount')

    await original.click()
    await expect(prompt).toHaveValue('Keep this draft')
    await expandChats(page)
    await chats.getByRole('button', { name: 'New chat', exact: true }).click()
    await page
      .getByRole('menuitem', {
        name: /In a new project.*Resumes draft in Design/,
      })
      .click()
    await expect(links).toHaveCount(3)
    await expect(prompt).toBeFocused()
    await expect(prompt).toHaveValue('Design a motor mount')

    await openUserSettings(page)
    await page.getByTestId('settings-close-button').click()
    await expectWorkspaceVisit(page, 'design')
    await expect(prompt).toHaveValue('Design a motor mount')

    await send.click()
    await title.fill('Motor mount')
    await title.press('Enter')
    await expectWorkspaceVisit(page, 'modeling')
    await expect(links).toHaveCount(3)
    await expect(
      tabs.getByRole('link', { name: 'Motor mount', exact: true })
    ).toHaveAttribute('aria-current', 'page')
    await expect(page.getByLabel('Project locked')).toBeVisible()
    await expect(
      page.getByTestId('zookeeper-conversation-scroll')
    ).toContainText('Design a motor mount')
    await original.click()
    await expect(prompt).toHaveValue('Keep this draft')
  }
)

test(
  'the chat scrollbar fades after scrolling without shifting messages',
  { tag: ['@web', '@zookeeper'] },
  async ({ page }) => {
    await openHome(page)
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
  'Home keeps the picker after sending and Design locks the active project',
  { tag: ['@web', '@zookeeper'] },
  async ({ page }) => {
    await openHome(page)
    const project = page.getByRole('combobox', { name: 'Project', exact: true })
    const prompt = page.getByRole('textbox', { name: 'Ask Zookeeper' })
    await project.click()
    await page.getByRole('option', { name: 'Cloud memory model' }).click()
    await expect(project).toHaveValue('Cloud memory model')
    const chats = await expandChats(page)
    await prompt.fill('Design a base plate')
    await page.getByRole('button', { name: 'Send', exact: true }).click()
    await expect(prompt).toHaveValue('')
    await expect(
      page.getByRole('button', { name: 'Expand Manufacturing' })
    ).toBeVisible()
    await expect(
      chats.getByRole('button', { name: /Design a base plate/ })
    ).toHaveAttribute('aria-current', 'true')
    await expect(chats.getByText('Draft', { exact: true })).toHaveCount(0)
    await expect(page.locator('[data-area-type="kcl.modeling"]')).toBeVisible()
    const current = page.getByRole('menuitem', {
      name: /^In Cloud memory model/,
    })
    await page
      .getByRole('region', { name: 'Zookeeper', exact: true })
      .getByRole('button', { name: 'New chat', exact: true })
      .click()
    await current.click()
    await expect(
      page.getByText(
        'Wait for Zookeeper to finish or stop the current response first.'
      )
    ).toBeVisible()
    await expect(project).toHaveValue('Cloud memory model')
    await project.click()
    await expect(
      page.getByRole('option', { name: 'New project' })
    ).toBeVisible()
    await project.press('Escape')
    await page.getByRole('combobox', { name: 'Workspace', exact: true }).click()
    await expect(
      page.getByRole('option', { name: 'Account', exact: true })
    ).toHaveCount(0)
    for (const name of ['Home', 'Design', 'Manufacture', 'Interface']) {
      await expect(page.getByRole('option', { name, exact: true })).toHaveCount(
        1
      )
    }
    await page.getByRole('option', { name: 'Design', exact: true }).click()
    await expectWorkspaceVisit(page, 'modeling')
    const lock = page.getByLabel('Project locked')
    await expect(lock).toBeVisible()
    await expect(project).toBeHidden()
    const field = page
      .locator('[data-zookeeper-prompt]')
      .filter({ has: prompt })
    await expect(field.getByRole('button', { name: 'Zoodle' })).toBeVisible()
    const icon = await lock.boundingBox()
    const box = await field.boundingBox()
    if (!icon || !box) throw new Error('Expected the project lock and prompt')
    expect(icon.y + icon.height).toBeLessThan(box.y)
    await prompt.fill('Round the corners')
    await page.getByRole('button', { name: 'Queue', exact: true }).click()
    const queued = page.getByRole('button', { name: 'Remove queued message 1' })
    await expect(queued).toBeVisible()
    await prompt.fill('Unsent reply')
    const url = page.url()
    await expandChats(page)
    await chats.getByRole('button', { name: 'New chat', exact: true }).click()
    await current.click()
    await expect(
      page.getByText(
        'Finish or remove queued messages before starting a new chat.'
      )
    ).toBeVisible()
    await expect(queued).toBeVisible()
    await expect(prompt).toHaveValue('Unsent reply')
    await expect(page).toHaveURL(url)
    await expect(lock).toBeVisible()
  }
)

test(
  'the Cancel icon stays centered beside Queue at wide and narrow widths',
  { tag: ['@web', '@zookeeper'] },
  async ({ page }) => {
    await openHome(page)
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
  'Escape closes the attachment preview and returns focus to the draft attachment',
  { tag: ['@web', '@zookeeper'] },
  async ({ page }) => {
    await openHome(page)
    const [chooser] = await Promise.all([
      page.waitForEvent('filechooser'),
      page.getByRole('button', { name: 'Attach files' }).click(),
    ])
    await chooser.setFiles({
      name: 'plate.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('Plate width 26 mm'),
    })
    const trigger = page.getByRole('button', { name: 'file plate.txt' })
    await trigger.click()
    const preview = page.getByRole('dialog', { name: 'Text preview' })
    await expect(preview).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(preview).toBeHidden()
    await expect(trigger).toBeFocused()
  }
)

test(
  'the paperclip stays inside the prompt as attachments wrap',
  { tag: ['@web', '@zookeeper'] },
  async ({ page }) => {
    await openHome(page)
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
    expect(initialButton.x).toBeGreaterThanOrEqual(initialInput.x)
    expect(initialButton.y).toBeGreaterThanOrEqual(
      initialInput.y + initialInput.height
    )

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
    expect(text.y).toBeGreaterThanOrEqual(input.y + input.height)
    expect(next.y).toBeGreaterThanOrEqual(text.y + text.height)
    expect(button.y).toBeGreaterThanOrEqual(next.y + next.height)
    expect(icon.y).toBeLessThan(text.y + text.height)
    await remove.click()
    await expect(label).toBeHidden()
    await expect(second).toBeVisible()
  }
)

test(
  'New chat uses the Zookeeper header and focuses the current draft',
  { tag: ['@web', '@zookeeper'] },
  async ({ page }) => {
    await openHome(page)
    const prompt = page.getByRole('textbox', { name: 'Ask Zookeeper' })
    const header = page.locator('[data-area-type="home.composer"] > header')
    const chats = await expandChats(page)
    await header.getByRole('button', { name: 'New chat', exact: true }).click()
    await expect(
      chats.getByRole('button', { name: /New chat.*New project.*Draft/ })
    ).toHaveAttribute('aria-current', 'true')
    await prompt.fill('Design a bracket')
    const resume = header.getByRole('button', {
      name: 'Resume draft',
      exact: true,
    })
    await expect(resume.locator('svg')).toBeVisible()
    await resume.click()
    await expect(prompt).toBeFocused()
    await expect(prompt).toHaveValue('Design a bracket')
  }
)

test(
  'a Home prompt starts at two lines, grows to four and scrolls on the fifth',
  { tag: ['@web', '@zookeeper'] },
  async ({ page }) => {
    await openHome(page)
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
    expect(await size()).toEqual({ lines: 4, scrolls: false })
    await prompt.fill('one\ntwo\nthree\nfour\nfive')
    expect(await size()).toEqual({ lines: 4, scrolls: true })
    await prompt.clear()
    expect(await size()).toEqual({ lines: 2, scrolls: false })
    await page.setViewportSize({ width: 360, height: 760 })
    await prompt.fill('one\ntwo\nthree\nfour')
    expect(await size()).toEqual({ lines: 4, scrolls: false })
  }
)

test(
  'every prompt focus pulses and fades without changing the field',
  { tag: ['@web', '@zookeeper'] },
  async ({ page }) => {
    await openHome(page)
    const prompt = page.getByRole('textbox', { name: 'Ask Zookeeper' })
    const send = page.getByRole('button', { name: 'Send', exact: true })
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
  'Home shows global context above the workspace and adds modeling controls on preview',
  { tag: ['@web', '@zookeeper'] },
  async ({ page }) => {
    await openHome(page)
    const left = page.locator('#statusbar-globals')
    const right = page.locator('#statusbar-locals')
    const bar = page.getByTestId('app-header')
    await expect(left.getByText('Global', { exact: true })).toBeVisible()
    const activity = bar.locator('[title^="Activity tray"]')
    await expect(bar.getByTestId('help-button')).toHaveCount(0)
    await expect(activity).toBeVisible()
    await expect(right.locator('[title^="Activity tray"]')).toHaveCount(0)
    await expect(bar.getByTestId('billing-remaining-bar')).toBeVisible()
    await expect(bar.getByTestId('environment-subdomain-bar')).toHaveCount(0)
    await expect(page.locator('#app-header + #statusbar')).toBeVisible()
    await expect(page.getByTestId('settings-link')).toHaveCount(0)
    await expect(
      page.getByRole('button', { name: 'Capture screenshot' })
    ).toHaveCount(0)
    await activity.click()
    const tray = page.getByRole('dialog', { name: 'Activity' })
    await expect(tray).toBeVisible()
    const bounds = await bar.boundingBox()
    if (!bounds) throw new Error('Missing app header')
    await expect
      .poll(async () => (await tray.boundingBox())?.y)
      .toBeGreaterThanOrEqual(bounds.y + bounds.height)
    await page.keyboard.press('Escape')
    await page.getByRole('combobox', { name: 'Project', exact: true }).click()
    await page.getByRole('option', { name: 'Cloud memory model' }).click()
    await expect(left.getByText('Global', { exact: true })).toHaveCount(0)
    const footer = page.locator('footer[aria-label="Modeling view status"]')
    await expect(
      footer.getByRole('button', { name: 'Capture screenshot' })
    ).toBeVisible()
    await expect(
      right.getByRole('button', { name: 'Capture screenshot' })
    ).toHaveCount(0)
    await expect(activity).toBeVisible()
  }
)

test(
  'Home keeps Design, Manufacturing and Interface below the chat and preview',
  { tag: ['@web', '@zookeeper'] },
  async ({ page }) => {
    await openHome(page)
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
    await openHome(page)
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

    // Keep the first draft still while typing. Once we switch projects,
    // the draft must be reachable from Chats.
    const chats = page.getByRole('region', { name: 'Chats', exact: true })
    await expect(chats).toHaveCount(0)
    await page.getByRole('combobox', { name: 'Project', exact: true }).click()
    await page.getByRole('option', { name: 'Cloud memory model' }).click()
    await expect(page.locator('[data-area-type="ttc"]')).toBeVisible()
    await expandChats(page)
    await expect(chats.getByRole('searchbox')).toBeVisible()
    await expect(chats.getByText('Draft', { exact: true })).toBeVisible()
    await chats.getByText('ne', { exact: true }).click()
    await expect(prompt).toHaveValue('ne')
  }
)

test(
  'completions and the command dialog open above a prompt near the bottom of the window',
  { tag: ['@web', '@zookeeper'] },
  async ({ page }) => {
    await openHome(page)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    // Keep more space above the prompt even when it shrinks to one line.
    await page.setViewportSize({ width: 1280, height: 380 })
    await expect(
      page.getByRole('region', { name: 'Chats', exact: true })
    ).toHaveCount(0)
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
    await openHome(page)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.setViewportSize({ width: 1280, height: 800 })
    await expect(
      page.getByRole('region', { name: 'Chats', exact: true })
    ).toHaveCount(0)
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
    const resized = await page
      .locator('[data-zookeeper-prompt]')
      .filter({ has: prompt })
      .boundingBox()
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

test(
  'Polished Area headers follow Light, Dark and System settings',
  { tag: ['@web', '@browsers', '@zookeeper'] },
  async ({ page }) => {
    await openHome(page)
    await page.emulateMedia({ colorScheme: 'dark' })
    const header = page.locator('[data-area-type="cad"] header').first()
    await openUserSettings(page)
    const polished = page
      .getByTestId('app-shininess')
      .getByRole('radio', { name: 'Polished' })
    await polished.click()
    await expect(polished).toBeChecked()
    const theme = page.getByTestId('app-theme')
    for (const name of ['Dark', 'Light', 'System']) {
      const option = theme.getByRole('radio', { name })
      await option.click()
      await expect(option).toBeChecked()
      await expect(header).toHaveCSS(
        'background-image',
        name === 'Light' ? /115deg/ : /128, 138, 156, 0\.07/
      )
    }

    await page
      .getByRole('dialog')
      .getByRole('button', { name: 'close' })
      .click()
    await page
      .getByRole('button', { name: 'Collapse Manufacturing', exact: true })
      .click()
    const rail = page.getByRole('toolbar', { name: 'Collapsed areas' }).filter({
      has: page.getByRole('button', { name: 'Expand Manufacturing' }),
    })
    await expect(rail).toHaveCSS('background-image', /128, 138, 156, 0\.07/)
    await page
      .locator('[data-area-type="cad"]')
      .getByRole('button', { name: /Cloud memory model/ })
      .first()
      .dblclick()
    const modeling = page.locator('[data-area-type="kcl.modeling"] > header')
    await expect(modeling).toHaveCSS('background-image', /128, 138, 156, 0\.07/)
  }
)

import { expect, test } from '@e2e/playwright/base-test'
import { setup } from '@e2e/playwright/lib/appSetup'
import { mockCloudStorage } from '@e2e/playwright/lib/cloudStorageFixture'
import { PROJECT_SHELL_FEATURE } from '@src/lib/projectSession/next/feature'

test.beforeEach(async ({ context, page }, info) => {
  await mockCloudStorage(context, { startEmpty: true })
  await setup(context, page, info, [PROJECT_SHELL_FEATURE])
  await page.goto('/home')
})

test(
  'Home shows command completions below the composer without moving it',
  { tag: ['@web', '@zookeeper'] },
  async ({ page }) => {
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
  'a command opens where its suggestions were and returns to the draft on cancel',
  { tag: ['@web', '@zookeeper'] },
  async ({ page }) => {
    const prompt = page.getByRole('textbox', { name: 'Ask Zookeeper' })
    const list = page.getByRole('listbox', { name: 'Command completions' })
    const panel = page.getByTestId('command-bar')
    await prompt.fill('create project')
    await expect(list).toBeVisible()
    const position = await list.boundingBox()
    await list.getByRole('option', { name: /Create project/ }).click()
    await expect(panel).toBeVisible()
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

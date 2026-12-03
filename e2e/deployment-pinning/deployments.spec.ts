/* eslint-disable no-restricted-imports -- This isolated production fixture uses real local module paths rather than application aliases. */
import { expect, test } from '@playwright/test'
import { deploymentFixture } from './fixture'

test(
  'old and new tabs load their own deployment without losing an unsaved document',
  { tag: ['@web', '@browsers'] },
  async ({ context }) => {
    const server = await deploymentFixture()
    const errors: string[] = []
    try {
      const old = await context.newPage()
      old.on('pageerror', (error) => errors.push(error.message))
      await old.goto(server.origin)
      await expect(old.getByTestId('deployment')).toHaveText('A')
      const unsaved = '@settings(kclVersion = 3.0)\nanswer = 99 // unsaved'
      await old.getByRole('textbox', { name: 'KCL source' }).fill(unsaved)
      await old
        .getByRole('textbox')
        .evaluate((textarea: HTMLTextAreaElement) =>
          textarea.setSelectionRange(12, 19)
        )
      server.deploy()
      const fresh = await context.newPage()
      fresh.on('pageerror', (error) => errors.push(error.message))
      await fresh.goto(server.origin)
      await expect(fresh.getByTestId('deployment')).toHaveText('B')
      expect(
        (await context.cookies()).find((cookie) => cookie.name === '__vdpl')
          ?.value
      ).toBe('dpl_B')

      await old.getByRole('button', { name: 'Open lazy feature' }).click()
      await expect(old.getByTestId('result')).toHaveText('A:A:A:1')
      await expect(old.getByTestId('result')).toHaveCSS(
        'color',
        'rgb(12, 34, 56)'
      )
      await expect(old.getByRole('textbox')).toHaveValue(unsaved)
      expect(
        await old
          .getByRole('textbox')
          .evaluate((textarea: HTMLTextAreaElement) => [
            textarea.selectionStart,
            textarea.selectionEnd,
          ])
      ).toEqual([12, 19])
      expect(
        await old.locator('body').getAttribute('data-initializations')
      ).toBe('1')
      await old.getByRole('button', { name: 'Undo' }).click()
      await expect(old.getByRole('textbox')).toHaveValue(
        '@settings(kclVersion = 3.0)\nanswer = 1'
      )

      await fresh.getByRole('button', { name: 'Open lazy feature' }).click()
      await expect(fresh.getByTestId('result')).toHaveText('B:B:B:2')
      expect(
        await fresh.locator('body').getAttribute('data-initializations')
      ).toBe('1')
      await expect
        .poll(
          () =>
            server.requests.filter((request) => request.path === '/icon.svg')
              .length
        )
        .toBe(2)
      const assets = server.requests.filter(
        (request) => request.path !== '/' && request.path !== '/favicon.ico'
      )
      expect(assets.length).toBeGreaterThan(10)
      expect(
        assets.every((request) => request.pin === request.deployment)
      ).toBe(true)
      expect(errors).toEqual([])
    } finally {
      await context.close()
      await server.close()
    }
  }
)

test('an unpinned old tab reproduces the missing lazy chunk after deployment', async ({
  page,
}) => {
  const server = await deploymentFixture(false)
  try {
    await page.goto(server.origin)
    await expect(page.getByTestId('deployment')).toHaveText('A')
    await page.getByRole('textbox').fill('unsaved code')
    server.deploy()
    await page.getByRole('button', { name: 'Open lazy feature' }).click()
    await expect(page.getByTestId('result')).toContainText('Error:')
    await expect(page.getByRole('textbox')).toHaveValue('unsaved code')
  } finally {
    await page.close()
    await server.close()
  }
})

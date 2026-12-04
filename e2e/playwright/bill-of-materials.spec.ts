import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from '@e2e/playwright/zoo-test'

test.use({ userFeatures: ['zds_project_shell_refactor'] })

test(
  'prints the edited local assembly from the BOM mode',
  { tag: ['@web', '@browsers'] },
  async ({ browserName, fs, page }, testInfo) => {
    const fixture = 'e2e/fixtures/bench-roller'
    const dir = '/local-spikes/bench-roller'
    await fs.mkdir(dir, { recursive: true })
    for (const file of (await readdir(fixture)).filter((name) =>
      name.endsWith('.kcl')
    )) {
      await fs.writeFile(
        `${dir}/${file}`,
        new Uint8Array(await readFile(join(fixture, file)))
      )
    }
    await page.goto(`/local/${encodeURIComponent(dir)}`)
    const mode = page.getByRole('button', { name: 'Mode for main.kcl' })
    await expect(mode).toBeVisible()
    await page.evaluate(() => {
      window.app.settings.actor.send({
        type: 'set.plugins.billOfMaterials',
        data: { level: 'user', value: true },
      })
    })
    await mode.click()
    await page.getByRole('button', { name: 'Code', exact: true }).click()
    const editor = page.getByRole('tabpanel').getByRole('textbox')
    await editor.press('ControlOrMeta+End')
    await page.keyboard.insertText('\nspareBracket = clone(bracket)\n')
    await mode.click()
    await page
      .getByRole('button', { name: 'Bill of materials', exact: true })
      .click()
    await expect(page.getByText('5 parts · 7 pieces')).toBeVisible()
    // Keep the print document mounted while checking the browser’s print layout.
    await page.evaluate(() => {
      window.print = () => {}
    })
    await page.getByRole('button', { name: 'Print BOM' }).click()
    await page.emulateMedia({ media: 'print' })
    const sheet = page.getByRole('article')
    await expect(sheet.getByText('5 parts · 7 pieces')).toBeVisible()
    await expect(
      sheet.getByRole('row', { name: /support-bracket\.kcl 3/ })
    ).toBeVisible()
    await expect(page.getByRole('button', { name: 'Print BOM' })).toBeHidden()
    if (browserName === 'chromium')
      await page.pdf({ path: testInfo.outputPath('bench-roller.pdf') })
  }
)

import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Fixtures } from '@e2e/playwright/fixtures/fixtureSetup'
import { paneRegion } from '@e2e/playwright/lib/paneSupport'
import { openUserSettings } from '@e2e/playwright/lib/settingsSupport'
import { expect, test } from '@e2e/playwright/zoo-test'

async function writeBenchRoller(fs: Fixtures['fs'], dir: string) {
  const fixture = 'e2e/fixtures/bench-roller'
  await fs.mkdir(dir, { recursive: true })
  for (const file of (await readdir(fixture)).filter((name) =>
    name.endsWith('.kcl')
  )) {
    await fs.writeFile(
      await fs.join(dir, file),
      new Uint8Array(await readFile(join(fixture, file)))
    )
  }
}

test(
  'toggles the BOM Area and prints the edited local assembly',
  { tag: ['@web', '@browsers'] },
  async ({ browserName, fs, page, editor }, testInfo) => {
    const dir = '/local-spikes/bench-roller'
    await writeBenchRoller(fs, dir)
    await page.goto(`/local/${encodeURIComponent(dir)}?file=main.kcl`)
    await expect(editor.codeContent).toContainText('support-bracket.kcl', {
      timeout: 20_000,
    })
    const togglePlugin = async (enabled: boolean) => {
      await openUserSettings(page)
      await page.getByRole('radio', { name: 'Plugins' }).click()
      const checkbox = page.getByRole('checkbox', { name: 'Bill of Materials' })
      await expect(checkbox).toBeChecked({ checked: !enabled })
      await checkbox.press('Space')
      await expect(checkbox).toBeChecked({ checked: enabled })
      await page.getByTestId('settings-close-button').click()
    }
    await togglePlugin(true)
    await editor.codeContent.press('ControlOrMeta+End')
    await page.keyboard.insertText('\nspareBracket = clone(bracket)\n')
    await paneRegion(page, 'code')
      .getByRole('combobox', { name: 'Area type' })
      .fill('Bill of Materials')
    await page.getByRole('option', { name: 'Bill of Materials' }).click()
    const bom = page.getByRole('region', { name: 'Bill of Materials' })
    await expect(bom.getByText('5 parts · 7 pieces')).toBeVisible()
    // Keep the print document mounted while checking the browser’s print layout.
    await page.evaluate(() => {
      window.print = () => {}
    })
    await bom.getByRole('button', { name: 'Print BOM' }).press('Enter')
    await page.emulateMedia({ media: 'print' })
    const sheet = page.getByRole('article')
    await expect(
      sheet.getByRole('heading', { name: 'Bill of Materials' })
    ).toBeVisible()
    await expect(sheet.getByText('5 parts · 7 pieces')).toBeVisible()
    await expect(
      sheet.getByRole('row', { name: /support-bracket\.kcl 3/ })
    ).toBeVisible()
    await expect(page.getByRole('button', { name: 'Print BOM' })).toBeHidden()
    if (browserName === 'chromium')
      await page.pdf({ path: testInfo.outputPath('bench-roller.pdf') })

    await page.emulateMedia({ media: 'screen' })
    await page.evaluate(() => window.dispatchEvent(new Event('afterprint')))
    await togglePlugin(false)
    await expect(bom).toHaveCount(0)
  }
)

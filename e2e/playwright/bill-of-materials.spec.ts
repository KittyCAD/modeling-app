import { readFile } from 'node:fs/promises'
import { paneRegion } from '@e2e/playwright/lib/paneSupport'
import { openUserSettings } from '@e2e/playwright/lib/settingsSupport'
import { expect, test } from '@e2e/playwright/zoo-test'

test(
  'toggles the BOM Area and prints the edited local assembly',
  { tag: ['@web', '@browsers'] },
  async ({ browserName, fs, page, editor }, testInfo) => {
    const dir = '/projects/bom'
    await fs.mkdir(dir, { recursive: true })
    await fs.writeFile(
      await fs.join(dir, 'bracket.kcl'),
      Uint8Array.from(await readFile('public/kcl-samples/bracket/main.kcl'))
    )
    await fs.writeFile(
      await fs.join(dir, 'main.kcl'),
      new TextEncoder().encode(
        '@settings(kclVersion = 3.0)\nimport "bracket.kcl"\n'
      )
    )
    await page.goto(`/local/${encodeURIComponent(dir)}?file=main.kcl`)
    await expect(editor.codeContent).toContainText('bracket.kcl', {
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
      .fill('BOM')
    await page.getByRole('option', { name: 'Bill of Materials' }).click()
    const bom = page.getByRole('region', { name: 'Bill of Materials' })
    await expect(bom.getByText('1 part · 2 pieces')).toBeVisible()
    await expect(bom.getByRole('row', { name: /bracket\.kcl 2/ })).toBeVisible()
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
    await expect(sheet.getByText('1 part · 2 pieces')).toBeVisible()
    await expect(
      sheet.getByRole('row', { name: /bracket\.kcl 2/ })
    ).toBeVisible()
    try {
      await expect(page.getByRole('button', { name: 'Print BOM' })).toBeHidden()
    } catch (error) {
      const layout = await page
        .evaluate(() => {
          const display = (element: Element | null) =>
            element && getComputedStyle(element).display
          return {
            printMedia: matchMedia('print').matches,
            sheetDisplay: display(document.querySelector('body > article')),
            rootDisplay: display(document.getElementById('root')),
          }
        })
        .catch(() => null)
      console.error('BOM print layout', layout)
      throw error
    }
    if (browserName === 'chromium')
      await page.pdf({ path: testInfo.outputPath('bill-of-materials.pdf') })

    await page.emulateMedia({ media: 'screen' })
    await page.evaluate(() => window.dispatchEvent(new Event('afterprint')))
    await togglePlugin(false)
    await expect(bom).toHaveCount(0)
  }
)

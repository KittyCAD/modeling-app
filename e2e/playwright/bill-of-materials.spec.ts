import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Fixtures } from '@e2e/playwright/fixtures/fixtureSetup'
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

test.use({ userFeatures: ['zds_project_shell_refactor'] })

test(
  'prints the edited local assembly from the BOM mode',
  { tag: ['@web', '@browsers'] },
  async ({ browserName, fs, page }, testInfo) => {
    const dir = '/local-spikes/bench-roller'
    await writeBenchRoller(fs, dir)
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

test.describe('legacy layout', () => {
  test.use({ userFeatures: [] })

  test(
    'toggles the BOM pane and follows edits in the open file',
    { tag: ['@web', '@browsers'] },
    async ({ fs, folderSetupFn, homePage, page, editor }) => {
      await folderSetupFn(async (directory) => {
        await writeBenchRoller(fs, await fs.join(directory, 'bench-roller'))
      })
      await homePage.waitForAuthentication()
      await homePage.openProject('bench-roller')
      await expect(editor.codeContent).toContainText('support-bracket.kcl')
      const togglePlugin = async (enabled: boolean) => {
        await page.getByRole('link', { name: 'settings Settings' }).click()
        await page.getByRole('radio', { name: 'Plugins' }).click()
        const checkbox = page.locator('#plugin-toggle-billOfMaterials')
        await expect(checkbox).toBeChecked({ checked: !enabled })
        await checkbox.press('Space')
        await expect(checkbox).toBeChecked({ checked: enabled })
        await page.getByTestId('settings-close-button').click()
      }
      const pane = page.getByTestId('bom-pane-button')
      await expect(pane).toHaveCount(0)
      await togglePlugin(true)
      await pane.click()
      const report = page.getByRole('region', { name: 'Bill of materials' })
      await expect(report).toContainText('5 parts · 6 pieces')
      await editor.codeContent.press('ControlOrMeta+End')
      await page.keyboard.insertText('\nspare = clone(bracket)\n')
      await expect(report).toContainText('5 parts · 7 pieces')
      await expect(
        report.getByRole('button', { name: 'Print BOM' })
      ).toBeEnabled()
      await togglePlugin(false)
      await expect(report).toHaveCount(0)
      await expect(pane).toHaveCount(0)
    }
  )
})

import { copyFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { openPane, paneRegion } from '@e2e/playwright/lib/paneSupport'
import { openUserSettings } from '@e2e/playwright/lib/settingsSupport'
import { expect, test } from '@e2e/playwright/zoo-test'

test(
  'Codex can replace the chat Area in a local project',
  { tag: ['@desktop', '@default-workspace'] },
  async ({ page, folderSetupFn, editor, homePage }) => {
    await folderSetupFn(async (dir) => {
      const project = join(dir, 'codex-bracket')
      await mkdir(project, { recursive: true })
      await copyFile(
        'public/kcl-samples/bracket/main.kcl',
        join(project, 'main.kcl')
      )
    })
    await page.setBodyDimensions({ width: 1480, height: 900 })
    await homePage.openProject('codex-bracket')
    await openPane(page, 'code')
    await expect(editor.codeContent).toContainText('bracketWidth', {
      timeout: 20_000,
    })
    const toggle = async (enabled: boolean) => {
      await openUserSettings(page)
      await page.getByRole('radio', { name: 'Plugins' }).click()
      const checkbox = page.getByRole('checkbox', {
        name: 'Codex',
        exact: true,
      })
      await expect(checkbox).toBeChecked({ checked: !enabled })
      await checkbox.press('Space')
      await expect(checkbox).toBeChecked({ checked: enabled })
      await page.getByTestId('settings-close-button').click()
    }
    await toggle(true)
    await openPane(page, 'ttc')
    const picker = paneRegion(page, 'ttc').getByRole('combobox', {
      name: 'Area type',
    })
    await picker.fill('Codex')
    await page.getByRole('option', { name: 'Codex' }).click()
    const area = page.getByTestId('area-codex')
    await expect(area.getByText(/Sends main.kcl/)).toBeVisible()
    await area.getByRole('button', { name: 'Explain the dimensions' }).click()
    await expect(
      area.getByRole('textbox', { name: 'Message Codex' })
    ).toHaveValue('Which dimensions control this model?')
    await toggle(false)
    await expect(
      area.getByRole('textbox', { name: 'Message Codex' })
    ).toHaveCount(0)
    await expect(editor.codeContent).toContainText('bracketWidth')
  }
)

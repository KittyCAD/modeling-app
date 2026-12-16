import { getPlaywrightDownloadDir } from '@e2e/playwright/lib/exportSupport'
import { expect, test } from '@e2e/playwright/zoo-test'
import { EXPORT_PROJECT_ARCHIVE_LABEL } from '@src/lib/constants'
import path from 'node:path'

test(
  'Imports an exported project ZIP through the file picker',
  { tag: ['@web', '@browsers', '@desktop'] },
  async ({ page, homePage, cmdBar, fs, folderSetupFn, tronApp }, testInfo) => {
    const title = 'archive-round-trip'
    const code = '@settings(kclVersion = 3.0)\nwidth = 42\n'
    const { dir } = await folderSetupFn(async (directory) => {
      const projectDir = await fs.join(directory, title)
      await fs.mkdir(projectDir, { recursive: true })
      await fs.writeFile(
        await fs.join(projectDir, 'main.kcl'),
        new TextEncoder().encode(code)
      )
    })

    await homePage.openProject(title)
    await page.getByTestId('project-sidebar-toggle').click()
    const exportProject = page
      .getByTestId('project-sidebar-menu')
      .getByText(EXPORT_PROJECT_ARCHIVE_LABEL, { exact: true })
    const zipName = `${title}.zip`
    const downloadDir = tronApp
      ? getPlaywrightDownloadDir(dir)
      : testInfo.outputPath('downloads')
    if (tronApp) {
      await exportProject.click()
      await expect(
        page.getByText('Exported successfully. [TEST]')
      ).toBeVisible()
    } else {
      const [download] = await Promise.all([
        page.waitForEvent('download'),
        exportProject.click(),
      ])
      expect(download.suggestedFilename()).toBe(zipName)
      await download.saveAs(path.join(downloadDir, zipName))
    }

    await page.getByTestId('app-logo').click()
    await homePage.projectsLoaded()
    await page.getByRole('button', { name: /Import project$/ }).click()
    await expect(
      page.getByRole('button', { name: 'Choose folder' })
    ).toBeVisible()
    const [chooser] = await Promise.all([
      page.waitForEvent('filechooser'),
      page.getByRole('button', { name: 'Choose ZIP' }).click(),
    ])
    await chooser.setFiles(path.join(downloadDir, zipName))
    await expect(cmdBar.currentArgumentInput).toHaveValue(zipName)
    await cmdBar.continue()
    await cmdBar.submit()

    await homePage.openProject(`${title}-1`)
    await expect(page).toHaveURL(new RegExp(`${title}-1.*main\\.kcl`))
    const importedMain = await fs.join(dir, `${title}-1`, 'main.kcl')
    expect(await fs.readFile(importedMain, 'utf8')).toBe(code)
  }
)

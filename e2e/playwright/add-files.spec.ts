import { areaFileName } from '@e2e/playwright/lib/editorTestUtils'
import {
  createProject,
  selectProjectAction,
} from '@e2e/playwright/lib/projectSupport'
import { readFile, writeFile } from 'node:fs/promises'
import { testsInputPath } from '@e2e/playwright/lib/testPaths'
import { expect, test } from '@e2e/playwright/zoo-test'
import { DefaultLayoutPaneID } from '@src/lib/layout/configs/default'

test(
  'Home: creates a sample project from the command palette',
  { tag: '@web' },
  async ({ page, homePage, cmdBar, editor, toolbar }) => {
    await homePage.projectsLoaded()
    await page.keyboard.press('ControlOrMeta+k')
    await expect(
      cmdBar.cmdOptions.getByText('Add file to project')
    ).toHaveCount(0)
    await cmdBar.chooseCommand('Create a sample')
    await cmdBar.selectOption({ name: 'Angle Gauge', exact: true }).click()
    await cmdBar.toBeClosed()
    await expect(page).toHaveURL(/\/(?:project|local)\/[^/?#]+(?:\?|$)/)
    await expect(page.getByTestId('app-header-project-name')).toHaveText(
      'Angle Gauge'
    )
    await expect(areaFileName(page)).toHaveText('main.kcl')
    await toolbar.openPane(DefaultLayoutPaneID.Code)
    await editor.expectEditor.toContain('Angle Gauge')

    await page.getByTestId('app-logo').click()
    await expect(page).toHaveURL(/\/home(?:[?#]|$)/)
    await page.getByRole('button', { name: /^Commands/ }).click()
    await cmdBar.chooseCommand('Create a sample')
    await cmdBar.selectOption({ name: 'Angle Gauge', exact: true }).click()
    await cmdBar.toBeClosed()
    await expect(page.getByTestId('app-header-project-name')).toHaveText(
      'Angle Gauge-1'
    )
  }
)

test.describe('Local Drive picker', () => {
  test(
    'Web: opens the picker and adds a local file',
    { tag: ['@web', '@browsers'] },
    async ({ page, homePage, toolbar, cmdBar }) => {
      await homePage.createAndGoToProject('local-drive')
      await expect(page.getByTestId('app-header-project-name')).toHaveText(
        'local-drive'
      )
      await toolbar.openPane(DefaultLayoutPaneID.Code)
      await toolbar.openPane(DefaultLayoutPaneID.Files)

      const fileName = 'cube.obj'
      const content = await readFile(testsInputPath(fileName), 'utf8')
      await cmdBar.openCmdBar()
      await cmdBar.chooseCommand('Add file to project')
      const chooserPromise = page.waitForEvent('filechooser')
      await cmdBar.selectOption({ name: 'Local Drive', exact: true }).click()
      const chooser = await chooserPromise
      await chooser.setFiles({
        name: fileName,
        mimeType: 'application/octet-stream',
        buffer: Buffer.from(content),
      })
      await expect(cmdBar.currentArgumentInput).toHaveValue(fileName)
      await cmdBar.progressCmdBar()
      await cmdBar.toBeClosed()
      await page.waitForFunction(
        () => window.app.projectOperations.pending.value === 0,
        undefined,
        { timeout: 30_000 }
      )

      await expect(
        page.getByRole('treeitem', { name: fileName, exact: true })
      ).toBeVisible()
      const projectPath = await page
        .getByTestId('project-sidebar-toggle')
        .getAttribute('title')
      if (!projectPath) throw new Error('No project is open')
      await expect
        .poll(() =>
          page.evaluate(
            async ({ fileName, projectPath }) => {
              const app = window.app
              return new TextDecoder().decode(
                await app.fileOperations.readFile(`${projectPath}/${fileName}`)
              )
            },
            { fileName, projectPath }
          )
        )
        .toBe(content)

      await toolbar.insertButton.click()
      await expect(
        cmdBar.selectOption({ name: fileName, exact: true })
      ).toBeVisible()
    }
  )

  test(
    'Web: opens a local KCL file in the editor',
    { tag: ['@web', '@browsers'] },
    async ({ page, homePage, toolbar, cmdBar, editor }) => {
      await homePage.createAndGoToProject('local-kcl')
      await expect(page.getByTestId('app-header-project-name')).toHaveText(
        'local-kcl'
      )
      await toolbar.openPane(DefaultLayoutPaneID.Code)
      const code = '@settings(kclVersion = 3.0)\n// Selected from Local Drive\n'

      await selectProjectAction(page, 'Add file to project')
      const chooserPromise = page.waitForEvent('filechooser')
      await cmdBar.selectOption({ name: 'Local Drive', exact: true }).click()
      const chooser = await chooserPromise
      await chooser.setFiles({
        name: 'picked.kcl',
        mimeType: 'text/plain',
        buffer: Buffer.from(code),
      })
      await expect(cmdBar.currentArgumentInput).toHaveValue('picked.kcl')
      await cmdBar.progressCmdBar()
      await expect(areaFileName(page)).toContainText('picked.kcl')
      await editor.expectEditor.toContain('Selected from Local Drive')
    }
  )

  test(
    'Desktop: adds a local file through the picker',
    { tag: '@desktop' },
    async ({ page, toolbar, cmdBar, fs, tronApp }, testInfo) => {
      if (!tronApp) throw new Error('Desktop app is required')
      const fileName = 'cube.obj'
      const content = await readFile(testsInputPath(fileName), 'utf8')
      const sourcePath = testInfo.outputPath(fileName)
      await writeFile(sourcePath, content)
      await createProject({ page, name: 'local-drive' })
      await toolbar.openPane(DefaultLayoutPaneID.Code)
      await toolbar.openPane(DefaultLayoutPaneID.Files)

      await cmdBar.openCmdBar()
      await cmdBar.chooseCommand('Add file to project')
      await cmdBar.selectOption({ name: 'Local Drive', exact: true }).click()
      await tronApp.electron.evaluate(({ dialog }, selectedPath) => {
        const originalOpenDialog = dialog.showOpenDialog.bind(dialog)
        dialog.showOpenDialog = async () => {
          dialog.showOpenDialog = originalOpenDialog
          return { canceled: false, filePaths: [selectedPath] }
        }
      }, sourcePath)
      await page.getByTestId('cmd-bar-arg-file-button').click()
      await expect(cmdBar.currentArgumentInput).toHaveValue(sourcePath)
      await cmdBar.progressCmdBar()
      await cmdBar.toBeClosed()

      await expect(
        page.getByRole('treeitem', { name: fileName, exact: true })
      ).toBeVisible()
      const projectPath = await page
        .getByTestId('project-sidebar-toggle')
        .getAttribute('title')
      if (!projectPath) throw new Error('No project is open')
      const filePath = await fs.join(projectPath, fileName)
      await expect.poll(() => fs.readFile(filePath, 'utf8')).toBe(content)

      await toolbar.insertButton.click()
      await expect(
        cmdBar.selectOption({ name: fileName, exact: true })
      ).toBeVisible()
    }
  )
})

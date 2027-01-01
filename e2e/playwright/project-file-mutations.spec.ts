import { paneRegion } from '@e2e/playwright/lib/paneSupport'
import type { Request } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { expectActiveFile } from '@e2e/playwright/lib/editorTestUtils'
import { expect, test as browserTest } from '@e2e/playwright/base-test'
import { test as appTest } from '@e2e/playwright/zoo-test'
import { prepareStorage } from '@e2e/playwright/lib/projectStorageFixture'
import { EditorFixture } from '@e2e/playwright/fixtures/editorFixture'
import { FileTreeFixture } from '@e2e/playwright/fixtures/fileTreeFixture'
import { CmdBarFixture } from '@e2e/playwright/fixtures/cmdBarFixture'
import { SceneFixture } from '@e2e/playwright/fixtures/sceneFixture'
import { testsInputPath } from '@e2e/playwright/lib/testPaths'

const web = process.env.TARGET === 'web'
const storageBrowserTest = browserTest.extend<{
  editor: EditorFixture
  fileTree: FileTreeFixture
}>({
  editor: async ({ page }, provide) => {
    await provide(new EditorFixture(page))
  },
  fileTree: async ({ page }, provide) => {
    await provide(new FileTreeFixture(page))
  },
})
const test = web ? storageBrowserTest : appTest

const code = '@settings(kclVersion = 3.0)\nvalue = 100\n'

storageBrowserTest(
  'counts only the files that succeeded in a mixed external drop',
  { tag: '@web' },
  async ({ context, page, fileTree }, testInfo) => {
    const storage = await prepareStorage('cloud', page, context, testInfo)
    const root = await storage.seedAndOpen('Partial drop', code)
    await fileTree.openPane()
    const dataTransfer = await page.evaluateHandle((contents) => {
      const data = new DataTransfer()
      data.items.add(new File([contents], 'missing.kcl'))
      data.items.add(new File([contents], 'guide.kcl'))
      for (const item of Array.from(data.items)) {
        // Synthetic files have no backing filesystem entry in WebKit.
        Object.defineProperty(item, 'webkitGetAsEntry', { value: () => null })
      }
      return data
    }, code)
    const restore = await page.evaluateHandle(() => {
      // Firefox can return a new File when reading the dropped item.
      // eslint-disable-next-line @typescript-eslint/unbound-method -- Called with the original File receiver below.
      const original = File.prototype.arrayBuffer
      File.prototype.arrayBuffer = async function () {
        if (this.name === 'missing.kcl') {
          throw new DOMException('File moved', 'NotFoundError')
        }
        return original.call(this)
      }
      return () => {
        File.prototype.arrayBuffer = original
      }
    })
    try {
      await page
        .getByTestId('file-explorer')
        .dispatchEvent('drop', { dataTransfer })
      await expect(
        page.getByText('Failed to import missing.kcl.')
      ).toBeVisible()
      await expect(page.getByText(/^Imported \d+ files?\.$/)).toHaveText(
        'Imported 1 file.'
      )
      expect(await storage.read(root, 'guide.kcl')).toBe(code)
    } finally {
      await restore.evaluate((reset) => reset())
      await restore.dispose()
      await dataTransfer.dispose()
    }
  }
)

storageBrowserTest(
  'imports a STEP preview into the selected KCL file and saves it',
  { tag: '@web' },
  async ({ context, page, fileTree, editor }, testInfo) => {
    const storage = await prepareStorage('cloud', page, context, testInfo, {
      modeling: true,
    })
    const assembly = '@settings(kclVersion = 3.0)\nassemblyValue = 24\n'
    const root = await storage.seedAndOpen('STEP preview import', code, {
      'assembly.kcl': assembly,
      'cube.step': await readFile(testsInputPath('cube.step'), 'utf8'),
    })
    const cmdBar = new CmdBarFixture(page)

    await fileTree.openPane()
    await editor.openPaneAndRevealCode()
    await fileTree.openFile('assembly.kcl')
    await expectActiveFile(page, 'assembly.kcl')
    await fileTree.openFile('cube.step')
    await expectActiveFile(page, 'cube.step')
    await page
      .getByRole('button', { name: 'Import in current file', exact: true })
      .click()

    await expectActiveFile(page, 'assembly.kcl')
    await new SceneFixture(page).connectionEstablished()
    await expect
      .poll(() => cmdBar.getState())
      .toMatchObject({
        stage: 'arguments',
        currentArgKey: 'localName',
        headerArguments: { Path: 'cube.step' },
      })
    await cmdBar.currentArgumentInput.fill('previewCube')
    await cmdBar.continue()
    await expect
      .poll(() => cmdBar.getState())
      .toMatchObject({
        stage: 'arguments',
        currentArgKey: 'Representation',
      })
    await cmdBar.continue()
    await expect
      .poll(() => cmdBar.getState())
      .toMatchObject({
        stage: 'review',
        headerArguments: { Path: 'cube.step', LocalName: 'previewCube' },
      })
    await cmdBar.submit()

    const importStatement = 'import "cube.step" as previewCube'
    await expect
      .poll(() => storage.read(root, 'assembly.kcl'))
      .toContain(importStatement)
    expect(await storage.read(root, 'assembly.kcl')).toContain(
      'assemblyValue = 24'
    )
    expect(await storage.read(root, 'main.kcl')).toBe(code)

    await storage.refresh()
    await fileTree.openPane()
    await fileTree.openFile('assembly.kcl')
    await expect(paneRegion(page, 'code').locator('.cm-content')).toContainText(
      importStatement
    )
  }
)

storageBrowserTest(
  'drops an external file at the root after passing over a folder',
  { tag: '@web' },
  async ({ context, page, fileTree }, testInfo) => {
    const storage = await prepareStorage('cloud', page, context, testInfo)
    const root = await storage.seedAndOpen('External drop', code, {
      'parts/other.kcl': code,
    })
    await fileTree.openPane()
    const folder = page.getByRole('treeitem', { name: 'parts', exact: true })
    const background = page.getByTestId('file-explorer')
    const dataTransfer = await page.evaluateHandle((contents) => {
      const data = new DataTransfer()
      data.items.add(new File([contents], 'spool.kcl'))
      return data
    }, code)
    try {
      await folder.dispatchEvent('dragenter', { dataTransfer })
      await folder.dispatchEvent('dragover', { dataTransfer })
      await background.dispatchEvent('dragover', { dataTransfer })
      await background.dispatchEvent('drop', { dataTransfer })
      await expect(
        page.getByRole('treeitem', { name: 'spool.kcl', exact: true })
      ).toHaveAttribute('aria-level', '1')
      expect(await storage.read(root, 'spool.kcl')).toBe(code)
    } finally {
      await dataTransfer.dispose()
    }
  }
)

appTest(
  'moves the only visible root file into a new folder and back to the root',
  { tag: '@desktop' },
  async ({ context, page, fileTree }, testInfo) => {
    const storage = await prepareStorage('local', page, context, testInfo)
    await page.setBodyDimensions({ width: 1200, height: 800 })
    const root = await storage.seedAndOpen('Root drop test', code)
    await fileTree.openPane()
    const tree = page.getByRole('tree', { name: 'Files Explorer' })
    const main = tree.getByRole('treeitem', { name: 'main.kcl' })
    const folder = tree.getByRole('treeitem', { name: 'parts' })
    const rootUrl = page.url()
    await expect(main).toHaveAttribute('aria-level', '1')

    await fileTree.createFolder('parts')
    await expect(folder).toHaveAttribute('aria-disabled', 'false')

    const rootFile = await storage.fs.join(root, 'main.kcl')
    const nestedFile = await storage.fs.join(root, 'parts', 'main.kcl')
    await main.hover()
    await page.mouse.down()
    await folder.hover()
    await folder.hover()
    await expect(folder).toHaveAttribute('aria-expanded', 'true')
    await page.mouse.up()
    await expectActiveFile(page, 'parts/main.kcl')
    await expect(page).toHaveURL(
      rootUrl.replace('file=main.kcl', 'file=parts%2Fmain.kcl')
    )
    await expect(main).toHaveAttribute('aria-level', '2')
    await expect(main).toHaveAttribute('aria-disabled', 'false')
    await expect(tree.locator('[role="treeitem"][aria-level="1"]')).toHaveCount(
      1
    )
    await expect(storage.read(root, 'parts/main.kcl')).resolves.toBe(code)
    await expect(storage.fs.stat(rootFile)).rejects.toBeDefined()
    await expect(storage.read(root, 'project.toml')).resolves.toContain(
      'default_file = "parts/main.kcl"'
    )

    await main.dragTo(page.getByTestId('file-explorer'))
    await expect(page).toHaveURL(rootUrl)
    await expectActiveFile(page, 'main.kcl')
    await expect(main).toHaveAttribute('aria-level', '1')
    await expect(main).toHaveAttribute('aria-disabled', 'false')
    await expect(storage.read(root)).resolves.toBe(code)
    await expect(storage.fs.stat(nestedFile)).rejects.toBeDefined()
    await expect(storage.read(root, 'project.toml')).resolves.toContain(
      'default_file = "main.kcl"'
    )

    // The desktop trace omits mocked error bodies. Keep only known categories during reload.
    const reports = new Set<string>()
    const recordReport = (request: Request) => {
      try {
        if (request.frame() !== page.mainFrame()) return
        if (request.isNavigationRequest()) reports.clear()
        if (!request.url().endsWith('/user/client-errors')) return
        const { code, message } = request.postDataJSON()
        if (code === 'route_error_boundary') {
          reports.add(
            message === 'The requested file is unavailable in this project'
              ? 'requested file unavailable'
              : code
          )
        } else if (
          code === 'file_operations_error' ||
          code === 'system_io_error'
        ) {
          reports.add(code)
        }
      } catch {
        // Keep the original failure if the frame or report is unavailable.
      }
    }
    page.on('request', recordReport)
    try {
      await page.reload()
      await expect(page).toHaveURL(rootUrl)
      await fileTree.openPane()
    } catch (error) {
      if (reports.size) console.error('Root file reload', [...reports])
      throw error
    } finally {
      page.off('request', recordReport)
    }
    await expect(main).toHaveAttribute('aria-level', '1')
  }
)

const storageKinds = web ? (['cloud'] as const) : (['local', 'cloud'] as const)

for (const backing of storageKinds) {
  test(
    `file creation, sibling rename, and open-file moves preserve edits (${backing})`,
    { tag: backing === 'local' ? '@desktop' : ['@web', '@desktop'] },
    async (
      { context, page, fileTree: fileTreeFixture, editor: editorFixture },
      testInfo
    ) => {
      const storage = await prepareStorage(backing, page, context, testInfo)
      if (!web) await page.setBodyDimensions({ width: 1200, height: 800 })
      const root = await storage.seedAndOpen('Mutation test', code, {
        'parts/component.kcl': code,
        'parts-extra/live.kcl': code,
        'passing-one/item.kcl': code,
        'passing-two/item.kcl': code,
      })
      await page.locator('.cm-content').first().waitFor({ state: 'visible' })

      await fileTreeFixture.openPane()
      await editorFixture.openPaneAndRevealCode()
      await expect(page.locator('.cm-content').first()).toContainText(
        'value = 100'
      )
      const tree = page.getByTestId('file-pane-scroll-container')
      const row = (name: string) =>
        tree.getByRole('treeitem', { name, exact: true })
      const waitForExplorerReady = async () => {
        await expect(tree.getByRole('treeitem').first()).toHaveAttribute(
          'aria-disabled',
          'false',
          { timeout: 30_000 }
        )
      }
      const finishNamingEntry = async (name: string) => {
        const field = page.getByTestId('file-rename-field')
        await field.fill(name)
        await field.press('Enter')
        await expect(field).toBeHidden()
        // Rows can appear before the mutation and project refresh finish.
        await waitForExplorerReady()
      }
      const read = (name: string) => storage.read(root, name)

      await test.step('a filename collision allocates a sibling without replacing bytes', async () => {
        await fileTreeFixture.startCreate('file')
        await finishNamingEntry('main')
        await expectActiveFile(page, 'main-1.kcl')
        expect(await read('main.kcl')).toBe(code)
        await expect(row('main.kcl')).toBeVisible()
      })
      await row('parts-extra').click()
      await row('live.kcl').click()
      await expectActiveFile(page, 'parts-extra/live.kcl')
      await test.step('renaming a sibling prefix leaves the active file in place', async () => {
        const activeUrl = page.url()
        await row('parts').click({ button: 'right' })
        await page.getByRole('button', { name: 'Rename', exact: true }).click()
        await finishNamingEntry('components')
        await expect(row('components')).toBeVisible()
        await expectActiveFile(page, 'parts-extra/live.kcl')
        await expect(page).toHaveURL(activeUrl)
      })
      await test.step('moving an open file keeps subsequent edits durable', async () => {
        const passingFolders = [row('passing-one'), row('passing-two')]
        const destination = row('components')
        await row('live.kcl').hover()
        await page.mouse.down()
        try {
          // Repeat each hover so the browser dispatches dragover on that row.
          for (const folder of passingFolders) {
            await folder.hover()
            await folder.hover()
            await page.waitForTimeout(100)
          }
          await destination.hover()
          await destination.hover()
          await expect(destination).toHaveAttribute('aria-expanded', 'true')
          for (const folder of passingFolders) {
            await expect(folder).toHaveAttribute('aria-expanded', 'false')
          }
        } finally {
          await page.mouse.up()
        }
        await waitForExplorerReady()
        await expectActiveFile(page, 'components/live.kcl')
        const editor = page.locator('.cm-content').first()
        await editor.click()
        await page.keyboard.press('ControlOrMeta+End')
        await page.keyboard.insertText('\n// saved after moving\n')
        await expect
          .poll(() => read('components/live.kcl'))
          .toContain('saved after moving')
        await page.reload()
        await expectActiveFile(page, 'components/live.kcl')
        await fileTreeFixture.openPane()
        await fileTreeFixture.ensureFolderOpen(row('components'), true)
        await expect(editor).toContainText('saved after moving')
      })
      await test.step('an empty folder survives reloading either backing', async () => {
        await fileTreeFixture.startCreate('folder')
        await finishNamingEntry('empty-folder')
        await expect(row('empty-folder')).toBeVisible()
        if (backing === 'cloud')
          await expect
            .poll(
              () => storage.remote.projects[0].files['.zoo-directories.json']
            )
            .toContain('empty-folder')
        await page.reload()
        await fileTreeFixture.openPane()
        await fileTreeFixture.ensureFolderOpen(row('components'), true)
        await row('empty-folder').waitFor({ state: 'visible' })
      })
      await test.step('moving the entrypoint updates its durable metadata', async () => {
        await row('main.kcl').click()
        await expectActiveFile(page, 'main.kcl')
        await row('main.kcl').dragTo(row('components'))
        await waitForExplorerReady()
        await expectActiveFile(page, 'components/main.kcl')
        await expect
          .poll(() => read('project.toml'))
          .toContain('default_file = "components/main.kcl"')
        await page.reload()
        await expectActiveFile(page, 'components/main.kcl')
        await page.locator('.cm-content').first().waitFor({ state: 'visible' })
        await expect(page.locator('.cm-content').first()).toContainText(
          'value = 100'
        )
      })
    }
  )
}

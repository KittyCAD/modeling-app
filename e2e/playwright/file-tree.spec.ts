import {
  areaFileName,
  projectHistoryButtons,
} from '@e2e/playwright/lib/editorTestUtils'
import { openUserSettings } from '@e2e/playwright/lib/settingsSupport'
import { paneRegion } from '@e2e/playwright/lib/paneSupport'
import { createProject } from '@e2e/playwright/lib/projectSupport'
import { executorInputPath } from '@e2e/playwright/lib/testPaths'
import {
  homeWorkspace,
  PLAYWRIGHT_TEST_SCOPE_KEY,
} from '@e2e/playwright/lib/appSetup'
import { expect, test } from '@e2e/playwright/zoo-test'
import {
  FILE_EXT,
  MAX_EDITOR_TEXT_FILE_BYTES,
  PROJECT_SETTINGS_FILE_NAME,
} from '@src/lib/constants'
import type { PromisifiedZooDesignStudioFS } from '@src/lib/fs-zds/interface'
import { DefaultLayoutPaneID } from '@src/lib/layout/configs/default'
import * as nodeFsP from 'fs/promises'
import { PNG } from 'pngjs'

const exists = async (
  fs: PromisifiedZooDesignStudioFS,
  filePath: string
): Promise<boolean> => {
  try {
    await fs.stat(filePath)
    return true
  } catch {
    return false
  }
}

test(
  'opens and saves text files from the project explorer',
  { tag: ['@desktop', '@windows'] },
  async ({ folderSetupFn, fs, homePage, toolbar, page, fileTree }) => {
    const projectName = 'text-files'
    const encoder = new TextEncoder()
    const csvRow = 'Bracket,2,Standard hardware for the base plate assembly\n'
    const { dir } = await folderSetupFn(async (dir) => {
      const projectPath = await fs.join(dir, projectName)
      await fs.mkdir(projectPath, { recursive: true })
      await fs.writeFile(
        await fs.join(projectPath, 'main.kcl'),
        encoder.encode('@settings(kclVersion = 3.0)\n')
      )
      await fs.writeFile(
        await fs.join(projectPath, 'config.toml'),
        encoder.encode('\ufefftitle = "Example"\r\n')
      )
      await fs.writeFile(
        await fs.join(projectPath, 'config'),
        encoder.encode('No extension')
      )
      await fs.writeFile(
        await fs.join(projectPath, 'unsupported.bin'),
        new Uint8Array([0])
      )
      await fs.writeFile(
        await fs.join(projectPath, 'large.csv'),
        encoder.encode(
          csvRow.repeat(
            Math.floor(MAX_EDITOR_TEXT_FILE_BYTES / csvRow.length) + 1
          )
        )
      )
      await fs.writeFile(
        await fs.join(projectPath, 'sample.step'),
        encoder.encode('ISO-10303-21;\nEND-ISO-10303-21;\n')
      )
    })
    await page.setBodyDimensions({ width: 1200, height: 800 })
    await homePage.openProject(projectName)
    await toolbar.openPane(DefaultLayoutPaneID.Files)
    await toolbar.closePane(DefaultLayoutPaneID.Code)

    const textEditor = paneRegion(page, 'code').getByRole('textbox')
    await fileTree.openFile('config.toml')
    await expect(textEditor).toContainText('title = "Example"')
    await textEditor.press('ControlOrMeta+End')
    await textEditor.pressSequentially('enabled = true')
    await textEditor.press('Enter')
    await page.evaluate(() => navigator.clipboard.writeText('count = 2\n'))
    await textEditor.press('ControlOrMeta+KeyV')
    const textFilePath = await fs.join(dir, projectName, 'config.toml')
    await expect
      .poll(async () => Array.from(await fs.readFile(textFilePath)))
      .toEqual(
        Array.from(
          encoder.encode(
            '\ufefftitle = "Example"\r\nenabled = true\r\ncount = 2\r\n'
          )
        )
      )

    await fileTree.openFile('unsupported.bin')
    await expect(
      page.getByText('This file is binary or is not UTF-8 text.', {
        exact: false,
      })
    ).toBeVisible()
    await expect(
      paneRegion(page, 'code').getByRole('button', {
        name: 'Import in current file',
        exact: true,
      })
    ).not.toBeVisible()

    await fileTree.openFile('large.csv')
    await page.getByRole('button', { name: 'Open anyway', exact: true }).click()
    await expect(textEditor).toContainText(csvRow.trimEnd())

    await fileTree.openFile('config')
    await expect(textEditor).toHaveText('No extension')
    await toolbar.closePane(DefaultLayoutPaneID.Code)
    const tree = page.getByRole('tree', { name: 'Files Explorer' })
    await tree.press('ArrowDown')
    await expect(
      page.getByRole('treeitem', { name: 'config', exact: true })
    ).toHaveAttribute('aria-selected', 'true')
    await tree.press('Enter')
    await expect(textEditor).toHaveText('No extension')

    await fileTree.openFile('sample.step')
    await expect(
      page.getByTestId('area-kcl.modeling').getByTestId('stream')
    ).toBeVisible()
    await toolbar.openPane(DefaultLayoutPaneID.Code)
    await expect(textEditor).toContainText('ISO-10303-21;')
    await paneRegion(page, 'code')
      .getByRole('button', { name: 'Import in current file', exact: true })
      .click({ trial: true })

    await fileTree.openFile('main.kcl')
    // STEP and KCL share the same Design layout, including the open Code pane.
    await expect(page.getByTestId('area-kcl.modeling')).toBeVisible()
    await expect(page.locator('.cm-content[data-language="kcl"]')).toBeVisible()
  }
)

test(
  'keeps .png when the new file name omits the extension',
  { tag: ['@web', '@desktop'] },
  async ({ folderSetupFn, fs, homePage, fileTree }) => {
    const projectName = 'rename-image'
    const png = PNG.sync.write(new PNG({ width: 1, height: 1 }))
    const { dir } = await folderSetupFn(async (dir) => {
      const root = await fs.join(dir, projectName)
      await fs.mkdir(root, { recursive: true })
      await fs.writeFile(await fs.join(root, 'main.kcl'), new Uint8Array())
      await fs.writeFile(await fs.join(root, 'plate.png'), new Uint8Array(png))
    })
    await homePage.openProject(projectName)
    await fileTree.openPane()
    await fileTree.renameFile('plate.png', 'cover')

    const original = await fs.join(dir, projectName, 'plate.png')
    const renamed = await fs.join(dir, projectName, 'cover.png')
    expect(Array.from(await fs.readFile(renamed))).toEqual(Array.from(png))
    expect(await exists(fs, original)).toBe(false)
  }
)

test(
  'finishes importing dropped files before enabling the explorer again',
  { tag: ['@web', '@browsers', '@desktop'] },
  async ({ page, folderSetupFn, fs, homePage, toolbar }) => {
    const projectName = 'external-file-drop'
    const contents = 'Contents imported from a dropped file.'
    const { dir } = await folderSetupFn(async (dir) => {
      const projectPath = await fs.join(dir, projectName)
      await fs.mkdir(projectPath, { recursive: true })
      await fs.writeFile(
        await fs.join(projectPath, 'main.kcl'),
        new TextEncoder().encode('@settings(kclVersion = 3.0)\n')
      )
    })
    await homePage.openProject(projectName)
    await toolbar.openPane(DefaultLayoutPaneID.Files)
    await page.getByRole('tree', { name: 'Files Explorer' }).waitFor()
    const mainFile = page.getByRole('treeitem', {
      name: 'main.kcl',
      exact: true,
    })
    await expect(mainFile).toBeEnabled()

    // Hold the browser file read so the busy state is observable before the
    // real import and project refresh finish.
    const fileRead = await page.evaluateHandle(() => {
      // eslint-disable-next-line @typescript-eslint/unbound-method -- Called with the original File receiver below.
      const original = File.prototype.arrayBuffer
      let release = () => {}
      const pending = new Promise<void>((resolve) => {
        release = resolve
      })
      File.prototype.arrayBuffer = async function () {
        if (this.name === 'notes.txt') await pending
        return original.call(this)
      }
      return {
        release: () => {
          File.prototype.arrayBuffer = original
          release()
        },
      }
    })
    const dataTransfer = await page.evaluateHandle((contents) => {
      const data = new DataTransfer()
      data.items.add(new File([contents], 'notes.txt', { type: 'text/plain' }))
      return data
    }, contents)
    // Keep this item alive through dispatch. WebKit can otherwise recreate it
    // without the override and look for the synthetic file on disk.
    const dropItem = await dataTransfer.evaluateHandle((data) =>
      Object.defineProperty(data.items[0], 'webkitGetAsEntry', {
        value: () => null,
      })
    )

    try {
      await mainFile.dispatchEvent('drop', { dataTransfer })
      const importedFile = page.getByRole('treeitem', {
        name: 'notes.txt',
        exact: true,
      })
      await expect(mainFile).toBeDisabled()
      await fileRead.evaluate(({ release }) => release())
      await expect(importedFile).toBeVisible()
      expect(
        await fs.readFile(await fs.join(dir, projectName, 'notes.txt'), 'utf8')
      ).toBe(contents)

      await expect(importedFile).toBeEnabled()
      await importedFile.click()
      await expect(paneRegion(page, 'code').getByRole('textbox')).toHaveText(
        contents
      )
    } finally {
      await fileRead.evaluate(({ release }) => release())
      await fileRead.dispose()
      await dropItem.dispose()
      await dataTransfer.dispose()
    }
  }
)

test.describe('desktop fixture isolation', { tag: '@desktop' }, () => {
  test('does not run init scripts outside the test that registered them', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      localStorage.setItem('persistCode', 'current test code')
    })
    await expect
      .poll(() => page.evaluate(() => localStorage.getItem('persistCode')))
      .toBe('current test code')

    await page.evaluate((testScopeKey) => {
      sessionStorage.setItem(testScopeKey, 'another test')
      localStorage.removeItem('persistCode')
    }, PLAYWRIGHT_TEST_SCOPE_KEY)
    await page.reload()

    await expect
      .poll(() => page.evaluate(() => localStorage.getItem('persistCode')))
      .toBeNull()
  })
})

test.describe(
  'when file tree creation navigates within the same project',
  { tag: ['@web', '@browsers'] },
  () => {
    test('creates a KCL file inside a folder without leaving the explorer disabled', async ({
      page,
      folderSetupFn,
      fs,
      homePage,
      scene,
      fileTree: fileTreeFixture,
    }) => {
      const { dir } = await folderSetupFn(async (dir) => {
        const testDir = await fs.join(dir, 'browser-file-tree-project')
        await fs.mkdir(await fs.join(testDir, 'parts'), { recursive: true })
        const testData = await nodeFsP.readFile(
          executorInputPath('basic_fillet_cube_end.kcl')
        )
        await fs.writeFile(await fs.join(testDir, 'main.kcl'), testData)
        await fs.writeFile(
          await fs.join(testDir, 'parts', 'existing.kcl'),
          testData
        )
      })

      await page.setViewportSize({ width: 1200, height: 500 })

      // Use app navigation so WebKit doesn't interrupt startup filesystem and
      // API requests by replacing the document while they are still in flight.
      await homePage.projectsLoaded()
      await homePage.openProject('browser-file-tree-project')
      await scene.settled()
      await fileTreeFixture.openPane()
      await expect
        .poll(
          async () =>
            await page.evaluate(() => {
              return {
                hasFolders:
                  window.app.projectOperations.projects.value.length > 0,
                pending: window.app.projectOperations.pending.value,
              }
            }),
          {
            timeout: 30_000,
            message: 'The initial project listing should complete',
          }
        )
        .toMatchObject({ hasFolders: true, pending: 0 })

      const filePaneScroll = page.getByTestId('file-pane-scroll-container')
      const partsFolder = filePaneScroll.getByRole('treeitem', {
        name: 'parts',
        exact: true,
      })
      await expect(partsFolder).toBeVisible()
      await partsFolder.click()
      const startingFilePath = await fs.join(
        dir,
        'browser-file-tree-project',
        'parts',
        'existing.kcl'
      )
      const expectedUrl = new URL(page.url())
      await filePaneScroll
        .getByRole('treeitem', { name: 'existing.kcl', exact: true })
        .click()
      expectedUrl.searchParams.set('file', 'parts/existing.kcl')
      await expect(page).toHaveURL(expectedUrl.href)
      await page.evaluate(() => window.app.projectLibraries.refreshProjects())

      // Reusing a name allocates a sibling and leaves the original bytes intact.
      const existingContents = await fs.readFile(startingFilePath, 'utf8')
      await fileTreeFixture.startCreate('file')
      await page.getByTestId('file-rename-field').fill('existing')
      await page.keyboard.press('Enter')
      await expect(
        filePaneScroll.getByRole('treeitem', {
          name: 'existing-1.kcl',
          exact: true,
        })
      ).toBeEnabled({ timeout: 30_000 })
      expectedUrl.searchParams.set('file', 'parts/existing-1.kcl')
      await expect(page).toHaveURL(expectedUrl.href)
      expect(await fs.readFile(startingFilePath, 'utf8')).toBe(existingContents)
      await expect(
        filePaneScroll.getByRole('treeitem', {
          name: 'existing.kcl',
          exact: true,
        })
      ).toBeVisible()

      await fileTreeFixture.startCreate('file')
      await page.getByTestId('file-rename-field').fill('nested-file')
      await page.keyboard.press('Enter')
      await expect(page.getByText('Successfully created file.')).toBeVisible({
        timeout: 30_000,
      })

      await expect(
        filePaneScroll.getByRole('treeitem', {
          name: 'nested-file.kcl',
          exact: true,
        })
      ).toBeVisible({ timeout: 30_000 })
      await expect
        .poll(
          async () =>
            await filePaneScroll
              .getByRole('treeitem')
              .evaluateAll((items) =>
                items.every(
                  (item) => item.getAttribute('aria-disabled') !== 'true'
                )
              ),
          {
            timeout: 30_000,
            message:
              'File tree should become interactive after creating the file',
          }
        )
        .toBeTruthy()
    })
  }
)
test.describe('when using the file tree to', { tag: '@desktop' }, () => {
  const fromFile = 'main.kcl'
  const toFile = 'hello.kcl'

  test(`rename ${fromFile} to ${toFile}, and doesn't crash on reload and settings load`, async ({
    homePage,
    page,
    scene,
    cmdBar,
    toolbar: toolbarFixture,
    editor: editorFixture,
    fileTree: fileTreeFixture,
  }, testInfo) => {
    await page.setBodyDimensions({ width: 1200, height: 500 })
    page.on('console', console.log)

    const projectName = 'project-000'
    await homePage.createAndGoToProject(projectName)
    await toolbarFixture.openPanes(['files', 'code'])

    // File the main.kcl with contents
    const kclCube = await nodeFsP.readFile(
      executorInputPath('cube.kcl'),
      'utf-8'
    )
    await editorFixture.pasteCode(kclCube)
    await scene.settled()
    await fileTreeFixture.renameFile(fromFile, toFile)
    await homePage.goToHomePageFromModeling()
    await homePage.openProject(projectName)

    await test.step('Postcondition: editor has same content as before the rename', async () => {
      await editorFixture.expectNormalizedCode(kclCube)
    })

    await test.step('Postcondition: opening and closing settings works', async () => {
      const settingsCloseButton = page.getByTestId('settings-close-button')
      await openUserSettings(page)
      await settingsCloseButton.click()
    })
  })

  test('create a new file with the same name as an existing file cancels the operation', async ({
    fs,
    folderSetupFn,
    page,
    homePage,
    scene,
    editor,
    fileTree,
  }) => {
    const projectName = 'cube'
    const mainFile = 'main.kcl'
    const secondFile = 'cylinder.kcl'
    const kclCube = await nodeFsP.readFile(
      executorInputPath('cube.kcl'),
      'utf-8'
    )
    const kclCylinder = await nodeFsP.readFile(
      executorInputPath('cylinder.kcl'),
      'utf-8'
    )

    const { dir } = await folderSetupFn(async (dir) => {
      const cubeDir = await fs.join(dir, projectName)
      await fs.mkdir(cubeDir, { recursive: true })
      const testData = await nodeFsP.readFile(executorInputPath('cube.kcl'))
      await fs.writeFile(
        await fs.join(cubeDir, mainFile),
        new Uint8Array(testData)
      )

      const testData2 = await nodeFsP.readFile(
        executorInputPath('cylinder.kcl')
      )
      await fs.writeFile(
        await fs.join(cubeDir, secondFile),
        new Uint8Array(testData2)
      )
    })

    await test.step(`Setup: Open project and navigate to ${secondFile}`, async () => {
      await homePage.expectState({
        projectCards: [
          {
            title: projectName,
            fileCount: 2,
          },
        ],
        sortBy: 'last-modified-desc',
      })

      await homePage.openProject(projectName)
      await scene.settled()

      await fileTree.openPane()
      await fileTree.selectFile(secondFile)
    })

    await test.step(`Attempt to rename ${secondFile} to ${mainFile}`, async () => {
      await fileTree.file(secondFile).click({ button: 'right' })
      await page.getByTestId('context-menu-rename').click()
      await page.getByTestId('file-rename-field').fill(mainFile)
      await page.keyboard.press('Enter')
      await expect(page.getByTestId('file-rename-field')).not.toBeAttached()
      await scene.settled()
    })

    await test.step('Postcondition: the source file remains active', async () => {
      await expect(areaFileName(page)).toContainText(secondFile)
      await expect(fileTree.file(secondFile)).toBeVisible()
      await expect(fileTree.file(mainFile)).toBeVisible()
      await editor.expectNormalizedCode(kclCylinder)
    })

    await test.step(`Postcondition: ${mainFile} is byte-for-byte unchanged`, async () => {
      const mainFileText = (await fs.readFile(
        await fs.join(dir, projectName, mainFile),
        { encoding: 'utf-8' }
      )) as unknown as string
      expect(mainFileText).toBe(kclCube)
    })

    await test.step(`Postcondition: ${secondFile} is byte-for-byte unchanged`, async () => {
      const secondFileText = (await fs.readFile(
        await fs.join(dir, projectName, secondFile),
        { encoding: 'utf-8' }
      )) as unknown as string
      expect(secondFileText).toBe(kclCylinder)
    })
  })

  test(
    `create new folders and that doesn't trigger a navigation`,
    { tag: ['@macos', '@windows'] },
    async ({
      page,
      homePage,
      scene,
      toolbar,
      cmdBar,
      fileTree: fileTreeFixture,
    }) => {
      await homePage.createAndGoToProject('project-000')
      await scene.settled()
      await toolbar.openPane(DefaultLayoutPaneID.Files)

      await fileTreeFixture.createFolder('folder')
      await fileTreeFixture.expectFileTreeState(['folder', 'main.kcl'])

      await fileTreeFixture.createFolder('folder.kcl')
      await fileTreeFixture.expectFileTreeState([
        'folder',
        'folder.kcl',
        'main.kcl',
      ])

      await expect(toolbar.fileName).toHaveText('main.kcl')
    }
  )

  test('opening a nested file keeps the project directory rooted at the project list', async ({
    fs,
    folderSetupFn,
    page,
    homePage,
    scene,
    toolbar,
    cmdBar,
    fileTree,
  }, testInfo) => {
    const projectName = 'nested-file-navigation'
    const folderName = 'parts'
    const nestedFileName = 'bolt.kcl'
    let nestedDir = ''

    const { dir } = await folderSetupFn(async (dir) => {
      const projectDir = await fs.join(dir, projectName)
      nestedDir = await fs.join(projectDir, folderName)
      await fs.mkdir(nestedDir, { recursive: true })

      const mainFileData = await nodeFsP.readFile(executorInputPath('cube.kcl'))
      const nestedFileData = await nodeFsP.readFile(
        executorInputPath('cylinder.kcl')
      )
      await fs.writeFile(
        await fs.join(projectDir, 'main.kcl'),
        new Uint8Array(mainFileData)
      )
      await fs.writeFile(
        await fs.join(nestedDir, nestedFileName),
        new Uint8Array(nestedFileData)
      )
    })

    const filePaneScroll = page.getByTestId('file-pane-scroll-container')
    const treeItem = (name: string) =>
      filePaneScroll.getByRole('treeitem', { name, exact: true })
    const projectDirectoryPath = () =>
      page.evaluate(() => window.app.projectLibraries.projectDirectoryPath)
    const nestedProjectSettingsFile = async () =>
      fs.join(nestedDir, PROJECT_SETTINGS_FILE_NAME)

    await test.step('Open project and reveal nested file', async () => {
      await homePage.openProject(projectName)
      await scene.settled()
      await toolbar.openPane(DefaultLayoutPaneID.Files)

      await fileTree.ensureFolderOpen(treeItem(folderName), true)
      await expect(treeItem(nestedFileName)).toBeVisible()
      await expect.poll(projectDirectoryPath).toBe(dir)
      expect(await exists(fs, await nestedProjectSettingsFile())).toBeFalsy()
    })

    await test.step('Open nested file without changing project directory', async () => {
      await treeItem(nestedFileName).click()
      await expect(toolbar.fileName).toContainText(nestedFileName)
      await scene.settled()
      await expect.poll(projectDirectoryPath).toBe(dir)
      await fileTree.expectFileTreeState([
        folderName,
        nestedFileName,
        'main.kcl',
      ])
      expect(await exists(fs, await nestedProjectSettingsFile())).toBeFalsy()
    })
  })

  test('deleting the last file leaves the project open without an active editor', async ({
    page,
    toolbar: toolbarFixture,
    editor: editorFixture,
    fileTree: fileTreeFixture,
  }, testInfo) => {
    await page.setBodyDimensions({ width: 1200, height: 500 })
    page.on('console', console.log)

    await createProject({ name: 'project-000', page })
    await toolbarFixture.openPanes(['files', 'code'])
    // File the main.kcl with contents
    const kclCube = await nodeFsP.readFile(
      'rust/kcl-lib/e2e/executor/inputs/cube.kcl',
      'utf-8'
    )
    await editorFixture.pasteCode(kclCube)

    const mainFile = 'main.kcl'

    await fileTreeFixture.deleteFile(mainFile)

    await expect(fileTreeFixture.file(mainFile)).not.toBeAttached()
    await expect(areaFileName(page)).not.toBeAttached()
    await expect(page.getByTestId('app-header-project-name')).toHaveText(
      'project-000'
    )
    await expect(editorFixture.codeContent).not.toBeVisible()
  })

  test('loading small file, then large, then back to small', async ({
    homePage,
    page,
    toolbar,
    scene,
    cmdBar,
    editor: editorFixture,
    fileTree: fileTreeFixture,
    debug: debugFixture,
  }, testInfo) => {
    await page.setViewportSize({ width: 1200, height: 500 })
    page.on('console', console.log)

    await homePage.createAndGoToProject('project-000')
    await scene.settled()
    await toolbar.openPanes(['files', 'code'])

    // Create a small file
    const kclCube = await nodeFsP.readFile(
      executorInputPath('cube.kcl'),
      'utf-8'
    )
    // pasted into main.kcl
    await editorFixture.pasteCode(kclCube)

    // Create a large lego file
    await fileTreeFixture.createFileAndWaitForNavigation('lego')
    const kclLego = await nodeFsP.readFile(
      executorInputPath('lego.kcl'),
      'utf-8'
    )
    await editorFixture.pasteCode(kclLego)

    await test.step('swap between small and large files', async () => {
      await debugFixture.open()
      // Previously created a file so we need to start back at main.kcl
      await fileTreeFixture.openFile('main.kcl')
      await debugFixture.expectCommandLog(
        '[data-message-type="execution-done"]',
        60_000
      )
      // Click the large file
      await fileTreeFixture.openFile('lego.kcl')
      // Once it is building, click back to the smaller file
      await fileTreeFixture.openFile('main.kcl')
      await debugFixture.expectCommandLog(
        '[data-message-type="execution-done"]',
        60_000
      )
      await debugFixture.close()
    })
  })
})

test.describe('Renaming in the file tree', { tag: '@desktop' }, () => {
  test('A file you have open', async ({
    folderSetupFn,
    page,
    fs,
    scene,
    cmdBar,
    fileTree: fileTreeFixture,
    editor: editorFixture,
  }, testInfo) => {
    const { dir } = await folderSetupFn(async (dir) => {
      await fs.mkdir(await fs.join(dir, 'Test Project'), { recursive: true })
      const testData = await nodeFsP.readFile(
        executorInputPath('basic_fillet_cube_end.kcl')
      )
      await fs.writeFile(
        await fs.join(dir, 'Test Project', 'main.kcl'),
        new Uint8Array(testData)
      )

      const testData2 = await nodeFsP.readFile(
        executorInputPath('cylinder.kcl')
      )
      await fs.writeFile(
        await fs.join(dir, 'Test Project', 'fileToRename.kcl'),
        new Uint8Array(testData2)
      )
    })

    await page.setViewportSize({ width: 1200, height: 500 })
    page.on('console', console.log)

    // Constants and locators
    const projectLink = page.getByText('Test Project')
    const fileLabel = areaFileName(page)
    const checkUnRenamedFS = async () => {
      const filePath = await fs.join(dir, 'Test Project', 'fileToRename.kcl')
      return await exists(fs, filePath)
    }
    const newFileName = 'newFileName'
    const checkRenamedFS = async () => {
      const filePath = await fs.join(dir, 'Test Project', `${newFileName}.kcl`)
      return await exists(fs, filePath)
    }
    const filePaneScroll = page.getByTestId('file-pane-scroll-container')
    const treeFileByLabel = (filename: string) =>
      filePaneScroll.getByRole('treeitem', { name: filename, exact: true })
    const fileToRename = treeFileByLabel('fileToRename.kcl')
    const renamedFile = treeFileByLabel('newFileName.kcl')
    const renameMenuItem = page.getByRole('button', { name: 'Rename' })
    const renameInput = page.getByPlaceholder('fileToRename.kcl')
    const codeLocator = page.locator('.cm-content')

    await test.step('Open project and file pane', async () => {
      await expect(projectLink).toBeVisible()
      await projectLink.click()
      await scene.settled()

      await expect(fileLabel).toBeAttached()
      await expect(fileLabel).toContainText('main.kcl')

      await fileTreeFixture.openPane()
      await expect(fileToRename).toBeVisible()
      expect(await checkUnRenamedFS()).toBeTruthy()
      expect(await checkRenamedFS()).toBeFalsy()
      await fileToRename.click()
      await expect(fileLabel).toContainText('fileToRename.kcl')
      await editorFixture.openPaneAndRevealCode()
      await expect(codeLocator).toContainText('circle(')
      await editorFixture.closePane()
    })

    await test.step('Rename the file', async () => {
      await fileToRename.click({ button: 'right' })
      await renameMenuItem.click()
      await expect(renameInput).toBeVisible()
      await renameInput.fill(newFileName)
      await page.keyboard.press('Enter')
      await expect(page.getByTestId('file-rename-field')).not.toBeAttached()
    })

    await test.step('Verify the file is renamed', async () => {
      await expect
        .poll(async () => await checkRenamedFS(), {
          timeout: 30_000,
          message: 'Renamed file should exist on disk',
        })
        .toBeTruthy()
      await expect
        .poll(async () => !(await checkUnRenamedFS()), {
          timeout: 30_000,
          message: 'Old path should disappear from disk after rename',
        })
        .toBeTruthy()
      await expect(
        renamedFile,
        'File tree should list the new filename after reading folders'
      ).toBeVisible({ timeout: 30_000 })
      await expect(
        fileToRename,
        'Old filename row should leave the file tree after rename'
      ).not.toBeAttached({ timeout: 30_000 })
    })

    await test.step('Verify we navigated', async () => {
      await expect(
        fileLabel,
        'Area header should show the renamed open file'
      ).toContainText(newFileName + FILE_EXT, { timeout: 30_000 })
      await expect(fileLabel).toHaveAttribute('title', newFileName + FILE_EXT)
      await expect(
        fileLabel,
        'Area header should no longer reference the old filename'
      ).not.toContainText('fileToRename.kcl', { timeout: 30_000 })
      await expect(
        fileLabel,
        'Area header should show only the renamed file, not main.kcl'
      ).not.toContainText('main.kcl', { timeout: 30_000 })
      await editorFixture.openPaneAndRevealCode()
      await expect(codeLocator).toContainText('circle(')
    })
  })

  test('A file you do not have open', async ({
    folderSetupFn,
    page,
    fs,
    scene,
    cmdBar,
    fileTree: fileTreeFixture,
    editor: editorFixture,
  }, testInfo) => {
    const { dir } = await folderSetupFn(async (dir) => {
      await fs.mkdir(await fs.join(dir, 'Test Project'), { recursive: true })
      const testData = await nodeFsP.readFile(
        executorInputPath('basic_fillet_cube_end.kcl')
      )
      await fs.writeFile(
        await fs.join(dir, 'Test Project', 'main.kcl'),
        testData
      )
      const testData2 = await nodeFsP.readFile(
        executorInputPath('cylinder.kcl')
      )
      await fs.writeFile(
        await fs.join(dir, 'Test Project', 'fileToRename.kcl'),
        testData2
      )
    })

    await page.setViewportSize({ width: 1200, height: 500 })
    page.on('console', console.log)

    // Constants and locators
    const newFileName = 'newFileName'
    const checkUnRenamedFS = async () => {
      const filePath = await fs.join(dir, 'Test Project', 'fileToRename.kcl')
      return await exists(fs, filePath)
    }
    const checkRenamedFS = async () => {
      const filePath = await fs.join(dir, 'Test Project', `${newFileName}.kcl`)
      return await exists(fs, filePath)
    }
    const projectLink = page.getByText('Test Project')
    const fileLabel = areaFileName(page)
    const filePaneScroll = page.getByTestId('file-pane-scroll-container')
    const treeFileByLabel = (filename: string) =>
      filePaneScroll.getByRole('treeitem', { name: filename, exact: true })
    const fileToRename = treeFileByLabel('fileToRename.kcl')
    const renamedFile = treeFileByLabel(newFileName + FILE_EXT)
    const renameMenuItem = page.getByRole('button', { name: 'Rename' })
    const renameInput = page.getByPlaceholder('fileToRename.kcl')
    const codeLocator = page.locator('.cm-content')

    await test.step('Open project and file pane', async () => {
      await expect(projectLink).toBeVisible()
      await projectLink.click()
      await scene.settled()

      await expect(fileLabel).toBeAttached()
      await expect(fileLabel).toContainText('main.kcl')

      await fileTreeFixture.openPane()
      await expect(fileToRename).toBeVisible()
      expect(await checkUnRenamedFS()).toBeTruthy()
      expect(await checkRenamedFS()).toBeFalsy()
    })

    await test.step('Rename the file', async () => {
      await fileToRename.click({ button: 'right' })
      await renameMenuItem.click()
      await expect(renameInput).toBeVisible()
      await renameInput.fill(newFileName)
      await page.keyboard.press('Enter')
      await expect(page.getByTestId('file-rename-field')).not.toBeAttached()
    })

    await test.step('Verify the file is renamed', async () => {
      await expect
        .poll(async () => await checkRenamedFS(), {
          timeout: 30_000,
          message: 'Renamed file should exist on disk',
        })
        .toBeTruthy()
      await expect
        .poll(async () => !(await checkUnRenamedFS()), {
          timeout: 30_000,
          message: 'Old path should disappear from disk after rename',
        })
        .toBeTruthy()
      await expect(
        renamedFile,
        'File tree should list the new filename after reading folders'
      ).toBeVisible({ timeout: 30_000 })
      await expect(
        fileToRename,
        'Old filename row should leave the file tree after rename'
      ).not.toBeAttached({ timeout: 30_000 })
    })

    await test.step('Verify we have not navigated', async () => {
      await expect(fileLabel).toContainText('main.kcl')
      await expect(fileLabel).not.toContainText(newFileName + FILE_EXT)
      await expect(fileLabel).not.toContainText('fileToRename.kcl')

      await editorFixture.openPaneAndRevealCode()
      await expect(codeLocator).toContainText('fillet(')
    })
  })

  test(`A folder you're not inside`, async ({
    folderSetupFn,
    homePage,
    page,
    fs,
    scene,
    cmdBar,
    fileTree: fileTreeFixture,
  }, testInfo) => {
    const { dir } = await folderSetupFn((dir) =>
      seedProjectWithNestedFile(fs, dir, 'Test Project', 'folderToRename')
    )

    await page.setViewportSize({ width: 1200, height: 500 })
    page.on('console', console.log)

    // Constants and locators
    const fileLabel = areaFileName(page)
    const folderToRename = fileTreeFixture.folder('folderToRename')
    const renamedFolder = fileTreeFixture.folder('newFolderName')
    const renameMenuItem = page.getByRole('button', { name: 'Rename' })
    const originalFolderName = 'folderToRename'
    const renameInput = page.getByPlaceholder(originalFolderName)
    const newFolderName = 'newFolderName'
    const checkUnRenamedFolderFS = async () => {
      const folderPath = await fs.join(dir, 'Test Project', originalFolderName)
      return await exists(fs, folderPath)
    }
    const checkRenamedFolderFS = async () => {
      const folderPath = await fs.join(dir, 'Test Project', newFolderName)
      return await exists(fs, folderPath)
    }

    await test.step('Open project and file pane', async () => {
      await homePage.openProject('Test Project')
      await scene.settled()

      await expect(fileLabel).toBeAttached()
      await expect(fileLabel).toContainText('main.kcl')

      await expect(fileLabel).toHaveAttribute('title', 'main.kcl')

      await fileTreeFixture.openPane()
      await expect(folderToRename).toBeVisible()
      expect(await checkUnRenamedFolderFS()).toBeTruthy()
      expect(await checkRenamedFolderFS()).toBeFalsy()
    })

    await test.step('Rename the folder', async () => {
      await folderToRename.click({ button: 'right' })
      await expect(renameMenuItem).toBeVisible()
      await renameMenuItem.click()
      await expect(renameInput).toBeVisible()
      await renameInput.fill(newFolderName)
      await page.keyboard.press('Enter')
    })

    await test.step('Verify the folder is renamed, and no navigation occurred', async () => {
      await expect(fileLabel).toHaveAttribute('title', 'main.kcl')

      await expect(fileLabel).toContainText('main.kcl')
      await expect(renamedFolder).toBeVisible()
      await expect(folderToRename).not.toBeAttached()
      expect(await checkUnRenamedFolderFS()).toBeFalsy()
      expect(await checkRenamedFolderFS()).toBeTruthy()
    })
  })

  test(`A folder you are inside`, async ({
    page,
    folderSetupFn,
    fs,
    scene,
    cmdBar,
    fileTree: fileTreeFixture,
  }, testInfo) => {
    const { dir } = await folderSetupFn((dir) =>
      seedProjectWithNestedFile(fs, dir, 'Test Project', 'folderToRename')
    )

    await page.setViewportSize({ width: 1200, height: 500 })
    page.on('console', console.log)

    // Constants and locators
    const projectLink = page.getByText('Test Project')
    const fileLabel = areaFileName(page)
    const folderToRename = fileTreeFixture.folder('folderToRename')
    const renamedFolder = fileTreeFixture.folder('newFolderName')
    const fileWithinFolder = fileTreeFixture.file('someFileWithin.kcl')
    const renameMenuItem = page.getByRole('button', { name: 'Rename' })
    const originalFolderName = 'folderToRename'
    const renameInput = page.getByPlaceholder(originalFolderName)
    const newFolderName = 'newFolderName'
    const checkUnRenamedFolderFS = async () => {
      const folderPath = await fs.join(dir, 'Test Project', originalFolderName)
      return await exists(fs, folderPath)
    }
    const checkRenamedFolderFS = async () => {
      const folderPath = await fs.join(dir, 'Test Project', newFolderName)
      return await exists(fs, folderPath)
    }

    await test.step('Open project and navigate into folder', async () => {
      await expect(projectLink).toBeVisible()
      await projectLink.click()
      await scene.settled()

      await expect(fileLabel).toBeAttached()
      await expect(fileLabel).toContainText('main.kcl')

      await expect(fileLabel).toHaveAttribute('title', 'main.kcl')

      await fileTreeFixture.openPane()
      await expect(folderToRename).toBeVisible()
      await folderToRename.click()
      await expect(fileWithinFolder).toBeVisible()
      await fileWithinFolder.click()

      await expect(fileLabel).toContainText('someFileWithin.kcl')
      await expect(fileLabel).toHaveAttribute(
        'title',
        await fs.join(originalFolderName, 'someFileWithin.kcl')
      )
      expect(await checkUnRenamedFolderFS()).toBeTruthy()
      expect(await checkRenamedFolderFS()).toBeFalsy()
    })

    await test.step('Rename the folder', async () => {
      await folderToRename.click({ button: 'right' })
      await expect(renameMenuItem).toBeVisible()
      await renameMenuItem.click()
      await expect(renameInput).toBeVisible()
      await renameInput.fill(newFolderName)
      await page.keyboard.press('Enter')
    })

    await test.step('Verify the folder is renamed, and navigated to new path', async () => {
      await expect(fileLabel).toContainText('someFileWithin.kcl')
      await expect(fileLabel).toHaveAttribute(
        'title',
        await fs.join(newFolderName, 'someFileWithin.kcl')
      )
      await expect(renamedFolder).toBeVisible()
      await expect(folderToRename).not.toBeAttached()

      expect(await checkUnRenamedFolderFS()).toBeFalsy()
      expect(await checkRenamedFolderFS()).toBeTruthy()
    })
  })
})

test.describe('Deleting items from the file pane', { tag: '@desktop' }, () => {
  test(
    `delete file when main.kcl exists, navigate to main.kcl`,
    { tag: '@windows' },
    async (
      {
        page,
        folderSetupFn,
        scene,
        cmdBar,
        fs,
        fileTree: fileTreeFixture,
        editor: editorFixture,
      },
      testInfo
    ) => {
      let mainPath = ''
      let originalMainBytes = new Uint8Array()
      await folderSetupFn(async (dir) => {
        const testDir = await fs.join(dir, 'testProject')
        await fs.mkdir(testDir, { recursive: true })
        const testData = await nodeFsP.readFile(
          executorInputPath('cylinder.kcl')
        )
        mainPath = await fs.join(testDir, 'main.kcl')
        originalMainBytes = Uint8Array.from(testData)
        await fs.writeFile(mainPath, originalMainBytes)

        const testData2 = await nodeFsP.readFile(
          executorInputPath('basic_fillet_cube_end.kcl')
        )
        await fs.writeFile(
          await fs.join(testDir, 'fileToDelete.kcl'),
          testData2
        )
      })

      await page.setViewportSize({ width: 1200, height: 500 })
      page.on('console', console.log)

      // Constants and locators
      const projectCard = page.getByText('testProject')
      const fileLabel = areaFileName(page)
      const fileToDelete = fileTreeFixture.file('fileToDelete.kcl')
      const deleteMenuItem = page.getByRole('button', { name: 'Delete' })
      const deleteConfirmation = page.getByTestId('delete-confirmation')

      await test.step('Open project and navigate to fileToDelete.kcl', async () => {
        await projectCard.click()
        await scene.settled()

        await fileTreeFixture.openPane()

        await fileToDelete.click()

        await editorFixture.openPaneAndRevealCode()
        await expect(editorFixture.codeContent).toContainText(
          'getOppositeEdge(thing)'
        )
        await editorFixture.closePane()
      })

      await test.step('Delete fileToDelete.kcl', async () => {
        await fileToDelete.click({ button: 'right' })
        await expect(deleteMenuItem).toBeVisible()
        await deleteMenuItem.click()
        await expect(deleteConfirmation).toBeVisible()
        await deleteConfirmation.click()
      })

      await test.step('Check deletion and navigation', async () => {
        // CodeMirror uses LF internally even when the disk file uses CRLF.
        const expectedEditorCode = new TextDecoder()
          .decode(originalMainBytes)
          .replace(/\r\n?/g, '\n')
        await expect(fileToDelete).not.toBeVisible()
        await expect(fileLabel).toHaveAttribute('title', 'main.kcl')
        await expect(page).toHaveURL((url) => {
          const route =
            url.protocol === 'file:' ? url.hash.slice(1) : url.pathname
          return /^\/(local|project)\//.test(route)
        })
        expect(Array.from(await fs.readFile(mainPath))).toEqual(
          Array.from(originalMainBytes)
        )
        await fileTreeFixture.closePane()
        await editorFixture.openPaneAndRevealCode()
        await expect(editorFixture.codeContent).toHaveText(expectedEditorCode)
        await expect(fileLabel).toContainText('main.kcl')
      })
    }
  )

  test(`Delete folder we are not in, don't navigate`, async ({
    folderSetupFn,
    page,
    fs,
    scene,
    cmdBar,
    fileTree: fileTreeFixture,
    editor: editorFixture,
  }, testInfo) => {
    await folderSetupFn((dir) =>
      seedProjectWithNestedFile(fs, dir, 'Test Project', 'folderToDelete')
    )

    await page.setViewportSize({ width: 1200, height: 500 })
    page.on('console', console.log)

    // Constants and locators
    const projectCard = page.getByText('Test Project')
    const fileLabel = areaFileName(page)
    const folderToDelete = fileTreeFixture.folder('folderToDelete')
    const deleteMenuItem = page.getByRole('button', { name: 'Delete' })
    const deleteConfirmation = page.getByTestId('delete-confirmation')

    await test.step('Open project and open project pane', async () => {
      await projectCard.click()
      await scene.settled()
      await expect(fileLabel).toContainText('main.kcl')
      await editorFixture.closePane()
      await fileTreeFixture.openPane()
    })

    await test.step('Delete folderToDelete', async () => {
      await folderToDelete.click({ button: 'right' })
      await expect(deleteMenuItem).toBeVisible()
      await deleteMenuItem.click()

      await expect(deleteConfirmation).toBeVisible()
      await deleteConfirmation.click()
    })

    await test.step('Check deletion and no navigation', async () => {
      await expect(folderToDelete).not.toBeVisible()
      await expect(fileLabel).toContainText('main.kcl')
    })
  })

  test(`Delete folder we are in, navigate to main.kcl`, async ({
    folderSetupFn,
    page,
    fs,
    scene,
    cmdBar,
    fileTree: fileTreeFixture,
    editor: editorFixture,
  }, testInfo) => {
    await folderSetupFn((dir) =>
      seedProjectWithNestedFile(fs, dir, 'Test Project', 'folderToDelete')
    )

    await page.setViewportSize({ width: 1200, height: 500 })
    page.on('console', console.log)

    // Constants and locators
    const projectCard = page.getByText('Test Project')
    const fileLabel = areaFileName(page)
    const folderToDelete = fileTreeFixture.folder('folderToDelete')
    const fileWithinFolder = fileTreeFixture.file('someFileWithin.kcl')
    const deleteMenuItem = page.getByRole('button', { name: 'Delete' })
    const deleteConfirmation = page.getByTestId('delete-confirmation')

    await test.step('Open project and navigate into folderToDelete', async () => {
      await projectCard.click()
      await scene.settled()
      await expect(fileLabel).toContainText('main.kcl')
      await editorFixture.closePane()
      await fileTreeFixture.openPane()

      await folderToDelete.click()
      await expect(fileWithinFolder).toBeVisible()
      await fileWithinFolder.click()
      await expect(fileLabel).toContainText('someFileWithin.kcl')
    })

    await test.step('Delete folderToDelete', async () => {
      await folderToDelete.click({ button: 'right' })
      await expect(deleteMenuItem).toBeVisible()
      await deleteMenuItem.click()

      await expect(deleteConfirmation).toBeVisible()
      await deleteConfirmation.click()
    })

    await test.step('Check deletion and navigation to main.kcl', async () => {
      await expect(folderToDelete).not.toBeVisible()
      await expect(fileWithinFolder).not.toBeVisible()
      await expect(fileLabel).toContainText('main.kcl')
    })
  })
})

// Copied from tests above.
test(
  `external deletion of project navigates back home`,
  { tag: '@desktop' },
  async (
    {
      folderSetupFn,
      page,
      fs,
      scene,
      homePage,
      fileTree: fileTreeFixture,
      editor: editorFixture,
    },
    testInfo
  ) => {
    const TEST_PROJECT_NAME = 'Test Project'
    const { dir: projectsDirName } = await folderSetupFn((dir) =>
      seedProjectWithNestedFile(fs, dir, TEST_PROJECT_NAME, 'folderToDelete')
    )

    await page.setViewportSize({ width: 1200, height: 500 })

    // Constants and locators
    const fileLabel = areaFileName(page)
    const folderToDelete = fileTreeFixture.folder('folderToDelete')
    const fileWithinFolder = fileTreeFixture.file('someFileWithin.kcl')

    await test.step('Open project and navigate into folderToDelete', async () => {
      await homePage.openProject(TEST_PROJECT_NAME)
      await scene.settled()
      await expect(fileLabel).toContainText('main.kcl')
      await editorFixture.closePane()
      await fileTreeFixture.openPane()

      await folderToDelete.click()
      await expect(fileWithinFolder).toBeVisible()
      await fileWithinFolder.click()
      await expect(fileLabel).toContainText('someFileWithin.kcl')
    })

    // Point of divergence. Delete the project folder and see if it goes back
    // to the home view.
    await test.step('Delete projectsDirName/<project-name> externally', async () => {
      await fs.rm(await fs.join(projectsDirName, TEST_PROJECT_NAME), {
        recursive: true,
        force: true,
      })
    })

    await test.step('Check the app is back on the home view', async () => {
      const projects = homeWorkspace(page).locator('[data-area-type="cad"]')
      await expect(
        projects.getByRole('button', { name: 'Create Project', exact: true })
      ).toBeVisible()
      await expect(
        projects.getByText(TEST_PROJECT_NAME, { exact: true })
      ).toHaveCount(0)
    })
  }
)
test.describe(
  'Undo and redo do not keep history when navigating between files',
  { tag: '@desktop' },
  () => {
    test(`open a file, change something, open a different file, hitting undo should do nothing`, async ({
      folderSetupFn,
      page,
      fs,
      scene,
      cmdBar,
      fileTree: fileTreeFixture,
      editor: editorFixture,
    }, testInfo) => {
      await folderSetupFn(async (dir) => {
        const testDir = await fs.join(dir, 'testProject')
        await fs.mkdir(testDir, { recursive: true })
        const testData = await nodeFsP.readFile(
          executorInputPath('cylinder.kcl')
        )
        await fs.writeFile(await fs.join(testDir, 'main.kcl'), testData)

        const testData2 = await nodeFsP.readFile(
          executorInputPath('basic_fillet_cube_end.kcl')
        )
        await fs.writeFile(await fs.join(testDir, 'other.kcl'), testData2)
      })

      await page.setViewportSize({ width: 1200, height: 500 })
      page.on('console', console.log)

      // Constants and locators
      const projectCard = page.getByText('testProject')
      const otherFile = fileTreeFixture.file('other.kcl')

      await test.step('Open project and make a change to the file', async () => {
        await projectCard.click()
        await scene.settled()

        // Get the text in the code locator.
        const originalText = await editorFixture.codeContent.innerText()
        // Click in the editor and add some new lines.
        await editorFixture.codeContent.click()

        await page.keyboard.type(`sketch001 = startSketchOn(XY)
    some other shit`)

        // Ensure the content in the editor changed.
        const newContent = await editorFixture.codeContent.innerText()

        expect(newContent).not.toBe(originalText)
      })

      await test.step('navigate to other.kcl', async () => {
        await page.keyboard.press('Escape')
        await fileTreeFixture.openPane()

        await otherFile.click()
        await scene.settled()

        await editorFixture.openPaneAndRevealCode()
        await expect(editorFixture.codeContent).toContainText(
          'getOppositeEdge(thing)'
        )
      })

      await test.step('hit undo', async () => {
        // Get the original content of the file.
        const originalText = await editorFixture.codeContent.innerText()
        // Now hit undo
        await page.keyboard.down('ControlOrMeta')
        await page.keyboard.press('KeyZ')
        await page.keyboard.up('ControlOrMeta')

        await page.waitForTimeout(100)
        await expect(editorFixture.codeContent).toContainText(originalText)
      })
    })

    test(`open a file, change something, undo it, open a different file, hitting redo should do nothing`, async ({
      folderSetupFn,
      page,
      fs,
      scene,
      homePage,
      fileTree: fileTreeFixture,
      editor: editorFixture,
    }, testInfo) => {
      await folderSetupFn(async (dir) => {
        const testDir = await fs.join(dir, 'testProject')
        await fs.mkdir(testDir, { recursive: true })
        const testData = await nodeFsP.readFile(
          executorInputPath('cylinder.kcl')
        )
        await fs.writeFile(await fs.join(testDir, 'main.kcl'), testData)

        const testData2 = await nodeFsP.readFile(
          executorInputPath('basic_fillet_cube_end.kcl')
        )
        await fs.writeFile(await fs.join(testDir, 'other.kcl'), testData2)
      })

      await page.setViewportSize({ width: 1200, height: 500 })
      page.on('console', console.log)

      // Constants and locators
      const otherFile = fileTreeFixture.file('other.kcl')

      const code = editorFixture.codeContent
      const edit = 'redoMarker'
      const { undo, redo } = projectHistoryButtons(page)
      await test.step('Edit the first file, undo, redo and undo again', async () => {
        await homePage.openProject('testProject')
        await scene.settled()
        await editorFixture.openPaneAndRevealCode()
        const original = await code.innerText()
        // A caret jump and out-of-order input can leave identical text.
        const trace = await code.evaluateHandle((el, marker) => {
          const events: string[] = []
          let sequence = 0
          const view =
            el instanceof HTMLElement ? window.EditorView.findFromDOM(el) : null
          const before = (event: Event) => {
            if (event instanceof InputEvent) {
              const state = view?.state
              const key = [...marker].find((char) => char === event.data) ?? '?'
              events.push(
                `input ${++sequence} ${key} at ${state?.selection.main.head}/${state?.doc.length}`
              )
            }
          }
          el.addEventListener('beforeinput', before)
          const editor = document.querySelector(
            '[data-testid="native-file-menu"]'
          )?.playwrightProject?.editor
          // A newly opened Code surface shares its initial Text with the document.
          const documentEditor =
            view && editor?.state.doc === view.state.doc ? editor : undefined
          if (!documentEditor) {
            events.push('No matching project document for change ranges')
          }
          const stop = documentEditor?.subscribe(({ transactions }) => {
            for (const tr of transactions) {
              const source = tr.isUserEvent('input.type') ? 'typed' : 'other'
              tr.changes.iterChangedRanges((from, to, a, b) => {
                events.push(`${source} ${from}..${to} inserted ${b - a}`)
              })
            }
          })
          return () => {
            el.removeEventListener('beforeinput', before)
            stop?.()
            return events
          }
        }, edit)
        let matched = false
        try {
          await code.focus()
          await page.keyboard.type(edit)
          await expect(code).toContainText(edit)
          matched = true
        } finally {
          try {
            const events = await trace.evaluate((finish) => finish())
            if (!matched) {
              await testInfo.attach('redo-marker-input', {
                body: events.join('\n'),
                contentType: 'text/plain',
              })
            }
          } catch {
            // Preserve the original failure if the renderer or attachment is unavailable.
          }
          await trace.dispose().catch(() => {})
        }
        const edited = await code.innerText()

        await expect(undo).toBeEnabled()
        await page.keyboard.press('ControlOrMeta+KeyZ')
        await expect(code).toHaveText(original, { useInnerText: true })
        // The document changes before the history operation finishes.
        await expect(redo).toBeEnabled()
        await page.keyboard.press('ControlOrMeta+Shift+KeyZ')
        await expect(code).toHaveText(edited, { useInnerText: true })
        await expect(undo).toBeEnabled()
        await page.keyboard.press('ControlOrMeta+KeyZ')
        await expect(code).toHaveText(original, { useInnerText: true })
        await expect(redo).toBeEnabled()
      })

      await test.step('navigate to other.kcl', async () => {
        await fileTreeFixture.openPane()

        await otherFile.click()
        await expect(areaFileName(page)).toContainText('other.kcl')
        await editorFixture.openPaneAndRevealCode()
        await expect(code).toContainText('getOppositeEdge(thing)')
        await expect(code).not.toContainText(edit)
      })

      await test.step('hit redo', async () => {
        const original = await code.innerText()
        await code.focus()
        await page.keyboard.press('ControlOrMeta+Shift+KeyZ')
        await expect(code).toHaveText(original, { useInnerText: true })
        await expect(code).not.toContainText(edit)
      })
    })
  }
)

async function seedProjectWithNestedFile(
  fs: PromisifiedZooDesignStudioFS,
  dir: string,
  projectName: string,
  folderName: string
) {
  await fs.mkdir(await fs.join(dir, projectName), { recursive: true })
  await fs.mkdir(await fs.join(dir, projectName, folderName), {
    recursive: true,
  })
  const main = await nodeFsP.readFile(
    executorInputPath('basic_fillet_cube_end.kcl')
  )
  await fs.writeFile(await fs.join(dir, projectName, 'main.kcl'), main)
  const nested = await nodeFsP.readFile(executorInputPath('cylinder.kcl'))
  await fs.writeFile(
    await fs.join(dir, projectName, folderName, 'someFileWithin.kcl'),
    nested
  )
}

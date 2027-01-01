import { openPane, paneRegion } from '@e2e/playwright/lib/paneSupport'
import { selectProjectLibraries } from '@e2e/playwright/lib/appTestUtils'
import { playwrightProjectLibraries } from '@e2e/playwright/storageStates'
import { mockCloudStorage } from '@e2e/playwright/lib/cloudStorageFixture'
import { HomePageFixture } from '@e2e/playwright/fixtures/homePageFixture'
import type { PromisifiedZooDesignStudioFS } from '@src/lib/fs-zds/interface'
import { throwTronAppMissing } from '@e2e/playwright/lib/electron-helpers'
import { createProject } from '@e2e/playwright/lib/projectSupport'
import {
  executorInputPath,
  runningOnWindows,
} from '@e2e/playwright/lib/testPaths'
import {
  expectRenderedDiagnosticText,
  isOutOfViewInScrollContainer,
} from '@e2e/playwright/lib/textAssertions'
import {
  expectKeybindingsSettingsVisible,
  tomlToPerProjectSettings,
} from '@e2e/playwright/lib/settingsSupport'
import { expect, test } from '@e2e/playwright/zoo-test'
import type { Page } from '@playwright/test'
import {
  DEFAULT_PROJECT_KCL_FILE,
  PROJECT_IMAGE_NAME,
  REGEXP_UUIDV4,
} from '@src/lib/constants'
import { DefaultLayoutPaneID } from '@src/lib/layout/configs/default'
import type { ProjectLibrarySetting } from '@src/lib/projectLibraries'
import nodeFsSync from 'fs'
import nodeFs from 'fs/promises'
import path from 'path'
import { PNG } from 'pngjs'
import { NIL as uuidNIL } from 'uuid'

type ProjectCardContextMenuAction = 'rename' | 'delete'

test.describe('Design project creation', () => {
  test.use({
    userFeatures: [],
    context: async ({ context }, provide) => {
      await mockCloudStorage(context, { startEmpty: true })
      await provide(context)
    },
  })

  test(
    'Libraries creates projects from Design and in the selected library of an open project',
    { tag: ['@web', '@zookeeper'] },
    async ({ page, homePage, fs }) => {
      await page.setBodyDimensions({ width: 1400, height: 900 })
      const other = {
        title: 'Client Projects',
        path: '/documents/client-projects',
        type: 'directory',
      }
      await fs.mkdir(other.path, { recursive: true })
      await page.goto('/home?workspace=design')
      await selectProjectLibraries(page, [
        ...playwrightProjectLibraries(),
        other,
      ])
      await openPane(page, 'libraries')
      const libraries = page.getByRole('region', {
        name: 'Libraries',
        exact: true,
      })
      const create = libraries.getByRole('button', {
        name: 'Create project',
        exact: true,
      })
      await create.click()
      await homePage.projectTextName.fill('Library bracket')
      await homePage.projectButtonContinue.click()

      await expect(page).toHaveURL(/\/local\/.*library-bracket.*file=main\.kcl/)
      await paneRegion(page, 'code')
        .getByRole('combobox', { name: 'Area type' })
        .fill('Libraries')
      await page.getByRole('option', { name: 'Libraries', exact: true }).click()
      await libraries
        .getByRole('link', { name: 'Open Client Projects library' })
        .click()
      await expect(
        libraries.getByRole('heading', { name: other.title })
      ).toBeVisible()
      await create.click()
      await homePage.projectTextName.fill('Client hinge')
      await homePage.projectButtonContinue.click()
      await expect(page).toHaveURL(
        /\/local\/.*client-projects.*client-hinge.*file=main\.kcl/
      )
    }
  )

  test(
    'Create Project opens a local project in a new workspace tab',
    { tag: ['@web', '@zookeeper', '@default-workspace'] },
    async ({ page, homePage }) => {
      await page.routeWebSocket('**/ws/ml/copilot**', () => {})
      const design = page.locator('[data-area-type="cad"]')
      await design
        .getByRole('button', { name: 'Create CAD Project', exact: true })
        .click()
      await homePage.projectTextName.fill('Test bracket')
      await homePage.projectButtonContinue.click()

      await expect(page).toHaveURL(/\/local\/.*test-bracket.*file=main\.kcl/)
      const tabs = page.getByRole('navigation', { name: 'Workspace tabs' })
      await expect(tabs.getByRole('link')).toHaveCount(2)
      await expect(
        page.locator('[data-area-type="kcl.modeling"]')
      ).toBeVisible()
      await expect(page.locator('[data-area-type="ttc"]')).toBeVisible()
      await tabs.getByRole('link', { name: 'Home' }).click()
      await expect(
        design.getByText('Test bracket', { exact: true })
      ).toBeVisible()
    }
  )
})

test(
  'Create project units default to user settings and can be overridden',
  { tag: '@web' },
  async ({ page, homePage, cmdBar, editor, fs, folderSetupFn }) => {
    let otherLibraryPath = ''
    const { dir } = await folderSetupFn(async (dir) => {
      otherLibraryPath = await fs.join(await fs.dirname(dir), 'other-projects')
      await fs.mkdir(otherLibraryPath, { recursive: true })
    })
    await homePage.projectsLoaded()
    await page.evaluate(() => {
      window.app.settings.actor.send({
        type: 'set.modeling.defaultUnit',
        data: { level: 'user', value: 'in' },
      })
    })
    await page.waitForFunction(() =>
      window.app.settings.actor.getSnapshot().matches('idle')
    )
    await page.evaluate(
      (libraries) => {
        window.app.settings.actor.send({
          type: 'set.app.libraries',
          data: { level: 'user', value: libraries },
        })
      },
      [
        { title: 'Local Projects', path: dir, type: 'directory' },
        { title: 'Other Projects', path: otherLibraryPath, type: 'directory' },
      ]
    )
    await page.waitForFunction(() =>
      window.app.settings.actor.getSnapshot().matches('idle')
    )

    await homePage.createAndGoToProject('user-units')
    await editor.expectEditor.toContain('defaultLengthUnit = in')

    await page.evaluate(() => {
      window.app.settings.actor.send({
        type: 'set.modeling.defaultUnit',
        data: { level: 'project', value: 'ft' },
        doNotPersist: true,
      })
    })
    await page.waitForFunction(() =>
      window.app.settings.actor.getSnapshot().matches('idle')
    )
    await cmdBar.openCmdBar()
    await cmdBar.cmdSearchInput.fill('Create project')
    await cmdBar.chooseCommand('Create project')
    await expect
      .poll(() => cmdBar.getState())
      .toMatchObject({
        headerArguments: { Units: 'Inches' },
      })
    await cmdBar.currentArgumentInput.fill('explicit-units')
    await cmdBar.clickHeaderArgument('units')
    await expect
      .poll(() => cmdBar.getState())
      .toMatchObject({
        headerArguments: { Title: 'explicit-units' },
      })
    await cmdBar.selectOption({ name: /^Millimeters/ }).click()
    await expect(cmdBar.currentArgumentInput).toHaveValue('explicit-units')
    await cmdBar.clickHeaderArgument('libraryid')
    await cmdBar.selectOption({ name: 'Other Projects', exact: true }).click()
    await expect(cmdBar.currentArgumentInput).toHaveValue('explicit-units')
    await cmdBar.progressCmdBar()
    await editor.expectEditor.toContain('defaultLengthUnit = mm')
    const explicitFile = await fs.join(
      otherLibraryPath,
      'explicit-units',
      'main.kcl'
    )
    expect(new TextDecoder().decode(await fs.readFile(explicitFile))).toBe(
      '@settings(defaultLengthUnit = mm, kclVersion = 3.0)\n'
    )
  }
)

async function clickProjectCardContextMenuItem(
  page: Page,
  projectTitle: string,
  action: ProjectCardContextMenuAction
) {
  const projectLink = page
    .getByTestId('project-link')
    .filter({ hasText: projectTitle })
    .first()

  await expect(projectLink).toBeVisible()
  await projectLink.click({ button: 'right' })

  const menuItem = page.getByTestId(`project-card-context-${action}`)
  await expect(menuItem).toBeVisible()
  await menuItem.click()
}

test(
  'refreshes external project changes when requested',
  { tag: ['@desktop', '@macos', '@windows'] },
  async ({ page, fs, folderSetupFn, homePage }) => {
    const appLogo = page.getByTestId('app-logo')
    await expect(appLogo).toBeVisible()

    let targetDir = ''
    let externalCreatedProjectName = 'external-created-project-name'

    await folderSetupFn(async (dir) => {
      targetDir = dir
      const myDir = path.join(dir, externalCreatedProjectName)
      await fs.mkdir(myDir, { recursive: true })
      await fs.writeFile(
        path.join(myDir, DEFAULT_PROJECT_KCL_FILE),
        new TextEncoder().encode('meaningless nonsense here')
      )
    })

    await page.setBodyDimensions({ width: 1200, height: 500 })

    const projectLinks = page.getByTestId('project-link')
    await homePage.projectsLoaded()
    await expect(projectLinks).toContainText(externalCreatedProjectName)
    const refresh = page.getByRole('button', { name: 'Refresh projects' })
    await expect(refresh).toHaveAttribute('aria-busy', 'false')
    await page.clock.install()

    await fs.rename(
      path.join(targetDir, externalCreatedProjectName),
      path.join(targetDir, externalCreatedProjectName + '1')
    )

    await page.clock.runFor(7_000)
    await expect(page.getByTestId('project-title')).toHaveText(
      externalCreatedProjectName
    )
    externalCreatedProjectName += '1'
    await refresh.click()
    await expect(projectLinks).toContainText(externalCreatedProjectName)

    await fs.rm(path.join(targetDir, externalCreatedProjectName), {
      recursive: true,
      force: true,
    })

    await page.clock.runFor(5_000)
    await expect(projectLinks).toContainText(externalCreatedProjectName)
    await expect(refresh).toBeEnabled()
    await refresh.click()
    await expect(projectLinks).toHaveCount(0)
    await page.clock.resume()
  }
)

test(
  'open keyboard shortcuts from Account from home page',
  { tag: '@desktop' },
  async ({ page }, testInfo) => {
    await page.setBodyDimensions({ width: 1200, height: 500 })

    page.on('console', console.log)

    await page.getByTestId('user-sidebar-toggle').click()
    await page.getByRole('button', { name: 'Keyboard shortcuts' }).click()
    await expectKeybindingsSettingsVisible(page)
  }
)

test(
  'open keyboard shortcuts from Account from project page',
  { tag: '@desktop' },
  async ({ scene, cmdBar, context, page, fs, folderSetupFn }, testInfo) => {
    await folderSetupFn(async (dir) => {
      const bracketDir = path.join(dir, 'bracket')
      await seedProjectFromFixture(fs, bracketDir, 'cylinder-inches.kcl')
    })

    await page.setBodyDimensions({ width: 1200, height: 500 })

    // expect to see the text bracket
    await expect(page.getByText('bracket')).toBeVisible()
    await page.getByText('bracket').click()

    await scene.settled()

    await page.getByTestId('user-sidebar-toggle').click()
    await page.getByRole('button', { name: 'Keyboard shortcuts' }).click()
    await expectKeybindingsSettingsVisible(page)
  }
)

test(
  'open a file in a project works and renders, open another file in different project with errors, it should clear the scene',
  { tag: '@desktop' },
  async ({
    homePage,
    toolbar,
    scene,
    cmdBar,
    context,
    page,
    editor,
    fs,
    folderSetupFn,
  }) => {
    let bracketDir = ''
    await folderSetupFn(async (dir) => {
      bracketDir = path.join(dir, 'bracket')
      await fs.mkdir(bracketDir, { recursive: true })
      let testFileData = await nodeFs.readFile(
        executorInputPath('cylinder-inches.kcl')
      )
      await fs.writeFile(
        path.join(bracketDir, 'main.kcl'),
        new Uint8Array(testFileData)
      )
      const errorDir = path.join(dir, 'broken-code')
      await fs.mkdir(errorDir, { recursive: true })
      testFileData = await nodeFs.readFile(
        executorInputPath('broken-code-test.kcl')
      )
      await fs.writeFile(
        path.join(errorDir, 'main.kcl'),
        new Uint8Array(testFileData)
      )
    })

    await test.step('Opening the bracket project should load the stream', async () => {
      await homePage.openProject('bracket')
      await scene.settled()

      await expect(async () => {
        const thumbnail = PNG.sync.read(
          Buffer.from(
            await fs.readFile(path.join(bracketDir, '.zoo', PROJECT_IMAGE_NAME))
          )
        )
        expect(thumbnail.width).toBeGreaterThan(0)
        expect(thumbnail.height).toBeGreaterThan(0)
        expect(
          thumbnail.data.some((value, index) => index % 4 === 3 && value > 0)
        ).toBe(true)
      }).toPass()
    })

    await scene.doAndWaitForImageDiff(
      async () => {
        await toolbar.logoLink.click()
        await homePage.openProject('broken-code')
        await scene.settled({ expectError: true })

        await test.step('Verify error appears', async () => {
          await editor.scrollToText(
            "|> line(end = [0, wallMountL], tag = 'outerEdge')"
          )
          // error in gutter
          await expect(page.locator('.cm-lint-marker-error')).toBeVisible({
            timeout: 10_000,
          })
          // error text on hover
          await page.hover('.cm-lint-marker-error')
          const error = page
            .locator('.cm-tooltip-lint .cm-diagnosticText')
            .first()
          await expectRenderedDiagnosticText(
            error,
            'tag requires a value with type TagDecl, but found a value with type string.'
          )
        })
      },
      500,
      scene.streamWrapper
    )
  }
)

test(
  'open a file in a project works and renders, open another file in different project that is empty, it should clear the scene',
  { tag: '@desktop' },
  async ({
    toolbar,
    editor,
    scene,
    cmdBar,
    context,
    page,
    homePage,
    fs,
    folderSetupFn,
  }) => {
    await folderSetupFn(async (dir) => {
      const bracketDir = path.join(dir, 'bracket')
      await seedProjectFromFixture(fs, bracketDir, 'cylinder-inches.kcl')
      const emptyDir = path.join(dir, 'empty')
      await fs.mkdir(emptyDir, { recursive: true })
      await fs.writeFile(path.join(emptyDir, 'main.kcl'), new Uint8Array())
    })

    await test.step('Opening the bracket project should load the stream', async () => {
      await homePage.openProject('bracket')
      await scene.settled()
    })

    await scene.doAndWaitForImageDiff(
      async () => {
        await toolbar.logoLink.click()
        await homePage.openProject('empty')
        await scene.settled()
      },
      500,
      scene.streamWrapper
    )
  }
)

test(
  'open a file in a project works and renders, open empty file, it should clear the scene',
  { tag: '@desktop' },
  async ({
    scene,
    cmdBar,
    context,
    page,
    toolbar,
    editor,
    homePage,
    fs,
    folderSetupFn,
    fileTree,
  }) => {
    await folderSetupFn(async (dir) => {
      const bracketDir = path.join(dir, 'bracket')
      await seedProjectFromFixture(fs, bracketDir, 'cylinder-inches.kcl')
      await fs.writeFile(path.join(bracketDir, 'empty.kcl'), new Uint8Array())
    })

    await test.step('Opening the bracket project should load the stream', async () => {
      await homePage.openProject('bracket')
      await scene.settled()
    })

    await scene.doAndWaitForImageDiff(
      async () => {
        await toolbar.openPane(DefaultLayoutPaneID.Files)
        await fileTree.openFile('empty.kcl')
        await toolbar.closePane(DefaultLayoutPaneID.Files)
        await scene.settled()
      },
      500,
      scene.streamWrapper
    )

    await test.step('Ensure the code is empty', async () => {
      await editor.expectEditor.toBe('\n')
    })
  }
)

test(
  'open a file in a project works and renders, open another file in the same project with errors, it should clear the scene',
  { tag: '@desktop' },
  async ({
    scene,
    cmdBar,
    context,
    page,
    toolbar,
    homePage,
    editor,
    fs,
    folderSetupFn,
    fileTree,
  }) => {
    await folderSetupFn(async (dir) => {
      const bracketDir = path.join(dir, 'bracket')
      await seedProjectFromFixture(fs, bracketDir, 'cylinder-inches.kcl')

      const brokenFileData = await nodeFs.readFile(
        executorInputPath('broken-code-test.kcl')
      )
      await fs.writeFile(
        path.join(bracketDir, 'broken-code-test.kcl'),
        new Uint8Array(brokenFileData)
      )
    })

    await test.step('Opening the bracket project should load the stream', async () => {
      await homePage.openProject('bracket')
      await scene.settled()
    })

    await scene.doAndWaitForImageDiff(
      async () => {
        await toolbar.openPane(DefaultLayoutPaneID.Files)
        await fileTree.openFile('broken-code-test.kcl')
        await toolbar.closePane(DefaultLayoutPaneID.Files)
        await scene.settled({ expectError: true })

        await test.step('Verify error appears', async () => {
          await editor.scrollToText(
            "|> line(end = [0, wallMountL], tag = 'outerEdge')"
          )
          // error in gutter
          await expect(page.locator('.cm-lint-marker-error')).toBeVisible({
            timeout: 10_000,
          })
          // CodeMirror cancels a pending gutter tooltip on mouseout. Capture
          // pointer events across marker replacements during the file switch.
          const trace = await page
            .evaluateHandle(() => {
              const controller = new AbortController()
              const options = { signal: controller.signal, capture: true }
              const selector = '.cm-lint-marker-error'
              const events: string[] = []
              const start = performance.now()
              const ids = new WeakMap<Element, number>()
              let nextId = 1
              const markerId = (node: Element) => {
                const id = ids.get(node) ?? nextId++
                ids.set(node, id)
                return id
              }
              let lastEntered: number | null = null
              const record = (event: Event) => {
                const node = event.target
                let kind = event.type
                if (kind === 'scroll') {
                  if (!(node instanceof Node)) return
                  if (!node.contains(document.querySelector(selector))) return
                  if (
                    !(node instanceof Element && node.matches('.cm-scroller'))
                  ) {
                    kind = 'ancestor-scroll'
                  }
                } else {
                  if (!(node instanceof Element && node.matches(selector)))
                    return
                  const id = markerId(node)
                  if (kind === 'mouseover') lastEntered = id
                  kind = `${kind} #${id}`
                }
                const ms = Math.round(performance.now() - start)
                events.push(`${ms}ms ${kind}`)
                if (events.length > 12) events.shift()
              }
              const types = ['mouseover', 'mousemove', 'mouseout', 'scroll']
              for (const type of types)
                document.addEventListener(type, record, options)
              return () => {
                controller.abort()
                const marker = document.querySelector(selector)
                return {
                  events,
                  lastEntered,
                  markerAtEnd: marker ? markerId(marker) : null,
                  tooltipPresent: !!document.querySelector('.cm-tooltip-lint'),
                }
              }
            })
            .catch(() => null)
          let matched = false
          try {
            await page.hover('.cm-lint-marker-error')
            const error = page
              .locator('.cm-tooltip-lint .cm-diagnosticText')
              .first()
            await expectRenderedDiagnosticText(
              error,
              'tag requires a value with type TagDecl, but found a value with type string.'
            )
            matched = true
          } finally {
            if (trace) {
              const data = await trace
                .evaluate((finish) => finish())
                .catch(() => null)
              await trace.dispose().catch(() => {})
              if (!matched && data) {
                await test
                  .info()
                  .attach('broken-file-lint-hover', {
                    body: JSON.stringify(data),
                    contentType: 'application/json',
                  })
                  .catch(() => {})
              }
            }
          }
        })
      },
      500,
      scene.streamWrapper
    )
  }
)

test(
  'when code with error first loads you get errors in console',
  {
    tag: '@web',
  },
  async (
    { context, page, editor, fs, folderSetupFn, homePage, scene, cmdBar },
    testInfo
  ) => {
    await folderSetupFn(async (dir) => {
      const projectDir = path.join(dir, 'broken-code')
      await fs.mkdir(projectDir, { recursive: true })
      const testFileData = await nodeFs.readFile(
        executorInputPath('broken-code-test.kcl')
      )
      await fs.writeFile(
        path.join(projectDir, 'main.kcl'),
        new Uint8Array(testFileData)
      )
    })

    await page.setBodyDimensions({ width: 1200, height: 500 })
    await homePage.openProject('broken-code')
    await editor.openPane()

    // CodeMirror can omit the error line from the DOM until we scroll to it.
    const errorLine = "|> line(end = [0, wallMountL], tag = 'outerEdge')"
    await expect
      .poll(
        () =>
          editor.codeContent.evaluate((element) => {
            if (!(element instanceof HTMLElement)) {
              return ''
            }
            const view = window.EditorView.findFromDOM(element)
            return view?.state.doc.toString() ?? ''
          }),
        { timeout: 15_000 }
      )
      .toContain(errorLine)
    await scene.settled({ expectError: true })
    await editor.scrollToText(errorLine)
    await expect(editor.codeContent).toContainText(errorLine)

    // error in gutter
    await expect(page.locator('.cm-lint-marker-error')).toBeVisible()

    // error text on hover
    await page.locator('.cm-lint-marker-error').hover()
    const error = page.locator('.cm-tooltip-lint .cm-diagnosticText').first()
    await expectRenderedDiagnosticText(
      error,
      'tag requires a value with type TagDecl, but found a value with type string.',
      { timeout: 15_000 }
    )
    await expect(error.locator('code')).toHaveText(['TagDecl', 'string'])
  }
)

test(
  'Rename and delete projects, also spam arrow keys when renaming',
  {
    tag: '@desktop',
  },
  async ({ context, page, homePage, fs, folderSetupFn }, testInfo) => {
    await folderSetupFn(async (dir) => {
      await fs.mkdir(`${dir}/router-template-slate`, { recursive: true })
      let testFileData = await nodeFs.readFile(
        executorInputPath('router-template-slate.kcl')
      )
      await fs.writeFile(
        `${dir}/router-template-slate/main.kcl`,
        new Uint8Array(testFileData)
      )

      await fs.mkdir(`${dir}/bracket`, { recursive: true })
      testFileData = await nodeFs.readFile(
        executorInputPath('focusrite_scarlett_mounting_bracket.kcl')
      )
      await fs.writeFile(
        `${dir}/bracket/main.kcl`,
        new Uint8Array(testFileData)
      )

      await fs.mkdir(`${dir}/lego`, { recursive: true })
      testFileData = await nodeFs.readFile(executorInputPath('lego.kcl'), {})
      await fs.writeFile(`${dir}/lego/main.kcl`, new Uint8Array(testFileData))
    })

    await page.setBodyDimensions({ width: 1200, height: 600 })

    page.on('console', console.log)

    async function openProjectRenameForm(projectTitle: string) {
      await clickProjectCardContextMenuItem(page, projectTitle, 'rename')
    }

    await test.step('rename a project clicking buttons checking left and right arrow does not impact the text', async () => {
      await openProjectRenameForm('router-template-slate')

      const selectedText = await page.evaluate(() => {
        const selection = window.getSelection()
        return selection ? selection.toString() : ''
      })

      expect(selectedText).toBe('router-template-slate')

      await page.waitForTimeout(100)

      await page.keyboard.press('Backspace')
      await page.keyboard.type('updated project name')

      // spam arrow keys to make sure it doesn't impact the text
      for (let i = 0; i < 10; i++) {
        await page.keyboard.press('ArrowRight')
      }
      for (let i = 0; i < 30; i++) {
        await page.keyboard.press('ArrowLeft')
      }

      await homePage.projectCard
        .getByRole('button', { name: 'Rename project', exact: true })
        .click()

      await expect(page.getByText('Successfully renamed')).toBeVisible()
      await expect(page.getByText('Successfully renamed')).not.toBeVisible()
      await expect(page.getByText('updated project name')).toBeVisible()
    })

    await test.step('update a project by hitting enter', async () => {
      await openProjectRenameForm('updated project name')

      const selectedText = await page.evaluate(() => {
        const selection = window.getSelection()
        return selection ? selection.toString() : ''
      })

      expect(selectedText).toBe('updated project name')

      // type "updated project name"
      await page.keyboard.press('Backspace')
      await page.keyboard.type('updated name again')

      await page.keyboard.press('Enter')

      await expect(page.getByText('Successfully renamed')).toBeVisible()
      await expect(page.getByText('Successfully renamed')).not.toBeVisible()

      await expect(page.getByText('updated name again')).toBeVisible()
    })

    await test.step('Cancel and edit by clicking the x button', async () => {
      await openProjectRenameForm('updated name again')

      const selectedText = await page.evaluate(() => {
        const selection = window.getSelection()
        return selection ? selection.toString() : ''
      })

      expect(selectedText).toBe('updated name again')

      await page.keyboard.press('Backspace')
      await page.keyboard.type('dismiss this text')

      await homePage.projectCard
        .getByRole('button', { name: 'Cancel', exact: true })
        .click()

      await expect(page.getByText('updated name again')).toBeVisible()
    })

    await test.step('Cancel and edit by pressing esc', async () => {
      await openProjectRenameForm('updated name again')

      const selectedText = await page.evaluate(() => {
        const selection = window.getSelection()
        return selection ? selection.toString() : ''
      })

      expect(selectedText).toBe('updated name again')

      await page.keyboard.press('Backspace')
      await page.keyboard.type('dismiss this text')

      await page.keyboard.press('Escape')

      await expect(page.getByText('updated name again')).toBeVisible()
    })

    await test.step('delete a project by clicking the trash button', async () => {
      await clickProjectCardContextMenuItem(
        page,
        'updated name again',
        'delete'
      )

      await expect(page.getByText('This will permanently delete')).toBeVisible()

      await page.getByTestId('delete-confirmation').click()

      await expect(page.getByText('Successfully deleted')).toBeVisible()
      await expect(page.getByText('Successfully deleted')).not.toBeVisible()

      await expect(page.getByText('updated name again')).not.toBeVisible()
    })

    await test.step('rename a project to an empty string should make the field complain', async () => {
      await openProjectRenameForm('bracket')

      const selectedText = await page.evaluate(() => {
        const selection = window.getSelection()
        return selection ? selection.toString() : ''
      })

      expect(selectedText).toBe('bracket')

      // type "updated project name"
      await page.keyboard.press('Backspace')

      await page.keyboard.press('Enter')
      await page.waitForTimeout(100)
      await page.keyboard.press('Enter')
      await page.waitForTimeout(100)
      await page.keyboard.press('Escape')

      // expect the name not to have changed
      await expect(page.getByText('bracket')).toBeVisible()
    })

    await test.step(`rename a project to a duplicate name should error toast`, async () => {
      await openProjectRenameForm('bracket')

      const inputField = page.getByTestId('project-rename-input')
      await expect(inputField).toBeVisible()
      await expect(inputField).toBeFocused()
      await inputField.fill('lego')
      await page.keyboard.press('Enter')
      await expect(page.getByText('already exists')).toBeVisible()
      await expect(
        page.getByRole('status').filter({ hasText: 'already exists' })
      ).toHaveCount(1)
      await expect(page.getByText('bracket', { exact: true })).toBeVisible()
      await expect(page.getByText('lego', { exact: true })).toBeVisible()
    })
  }
)

test(
  'pressing "delete" on home screen should do nothing',
  {
    tag: '@desktop',
  },
  async ({ context, page, homePage, fs, folderSetupFn }, testInfo) => {
    await folderSetupFn(async (dir) => {
      await fs.mkdir(`${dir}/router-template-slate`, { recursive: true })
      const testFileData = await nodeFs.readFile(
        executorInputPath('router-template-slate.kcl')
      )
      await fs.writeFile(
        `${dir}/router-template-slate/main.kcl`,
        new Uint8Array(testFileData)
      )
    })
    await page.setBodyDimensions({ width: 1200, height: 500 })

    page.on('console', console.log)

    await expect(page.getByText('router-template-slate')).toBeVisible()
    await expect(page.getByText('Loading your Projects...')).not.toBeVisible()
    await homePage.expectIsCurrentPage()

    await page.keyboard.press('Delete')
    await page.waitForTimeout(200)
    await page.keyboard.press('Delete')

    // expect to still be on the home page
    await expect(page.getByText('router-template-slate')).toBeVisible()
    await homePage.expectIsCurrentPage()
  }
)

test.describe(`Project management commands`, { tag: '@desktop' }, () => {
  test(`Rename from project page`, async ({
    context,
    page,
    scene,
    cmdBar,
    fs,
    folderSetupFn,
  }, testInfo) => {
    const projectName = `my_project_to_rename`
    const projectTitle = 'Project to rename'
    const { dir } = await folderSetupFn(async (dir) => {
      await fs.mkdir(`${dir}/${projectName}`, { recursive: true })
      const testFileData = await nodeFs.readFile(
        'rust/kcl-lib/e2e/executor/inputs/router-template-slate.kcl'
      )
      await fs.writeFile(
        `${dir}/${projectName}/main.kcl`,
        new Uint8Array(testFileData)
      )
      await fs.writeFile(
        `${dir}/${projectName}/project.toml`,
        new TextEncoder().encode(`title = "${projectTitle}"\n`)
      )
    })

    // Constants and locators
    const projectHomeLink = page.getByTestId('project-link')

    const projectSidebarToggle = page.getByTestId('project-sidebar-toggle')
    const projectRenamedName = `my_project_after_rename_from_project`
    const commandContinueButton = page.getByRole('button', {
      name: 'Continue',
    })
    const toastMessage = page.getByText(`Successfully renamed`)

    await test.step(`Setup`, async () => {
      await page.setBodyDimensions({ width: 1200, height: 500 })
      page.on('console', console.log)

      await projectHomeLink.click()
      await scene.settled()
    })

    await test.step('Rename from the project menu', async () => {
      const renameProject = page.getByRole('button', { name: 'Rename project' })
      await page
        .getByRole('navigation', { name: 'Workspace tabs' })
        .getByRole('link', { name: projectTitle })
        .press('Shift+F10')
      await expect(renameProject).toBeVisible()
      await expect(renameProject).toBeFocused()
      await page.keyboard.press('Enter')

      const projectTab = page
        .getByTestId('cmd-bar-input-tab')
        .filter({ has: page.getByTestId('arg-name-oldname') })
      await expect(projectTab.getByTestId('header-arg-value')).toHaveText(
        projectTitle
      )

      const newNameInput = page.getByTestId('cmd-bar-arg-value')
      await expect(newNameInput).toHaveValue(projectTitle)
      await newNameInput.fill(projectRenamedName)

      await expect(commandContinueButton).toBeVisible()
      await commandContinueButton.click()

      await cmdBar.submit()

      await expect(toastMessage).toBeVisible()
    })

    await test.step(`Check the project was renamed (check breadcrumb)`, async () => {
      await expect(projectSidebarToggle).toBeVisible()
      await expect(page.getByTestId('app-header-project-name')).toContainText(
        projectRenamedName
      )
      const directories = await fs.readdir(dir)
      expect(directories).toContain(projectName)
      expect(directories).not.toContain(projectRenamedName)
      await page.reload()
      await expect(page.getByTestId('app-header-project-name')).toContainText(
        projectRenamedName
      )
    })
  })

  test(`Delete from project page`, async ({
    context,
    page,
    scene,
    cmdBar,
    fs,
    folderSetupFn,
  }, testInfo) => {
    const projectName = `my_project_to_delete`
    await folderSetupFn(async (dir) => {
      await fs.mkdir(`${dir}/${projectName}`, { recursive: true })
      const testFileData = await nodeFs.readFile(
        'rust/kcl-lib/e2e/executor/inputs/router-template-slate.kcl'
      )
      await fs.writeFile(
        `${dir}/${projectName}/main.kcl`,
        new Uint8Array(testFileData)
      )
    })

    // Constants and locators
    const projectHomeLink = page.getByTestId('project-link')
    const commandButton = page.getByRole('button', { name: 'Commands' })
    const commandOption = page.getByRole('option', {
      name: 'delete project',
    })
    const projectNameOption = page.getByRole('option', { name: projectName })
    const commandWarning = page.getByText('Are you sure you want to delete?')
    const toastMessage = page.getByText(`Successfully deleted`)
    const noProjectsMessage = page.getByText('No projects found')

    await test.step(`Setup`, async () => {
      await page.setBodyDimensions({ width: 1200, height: 500 })
      page.on('console', console.log)

      await projectHomeLink.click()
      await scene.settled()
    })

    await test.step(`Run delete command via command palette`, async () => {
      await commandButton.click()
      await commandOption.click()
      await projectNameOption.click()

      await expect(commandWarning).toBeVisible()
      await cmdBar.submit()

      await expect(toastMessage).toBeVisible()
    })

    await test.step(`Check the project was deleted and we navigated home`, async () => {
      await new HomePageFixture(page).projectsLoaded()
      await expect(noProjectsMessage).toBeVisible()
    })
  })
  test(
    `Rename from home page`,
    { tag: '@web' },
    async ({ page, homePage, cmdBar, fs, folderSetupFn }) => {
      const projectName = `my_project_to_rename`
      const existingProjectName = 'existing-project'
      const existingProjectTitle = 'Existing Project'
      await folderSetupFn(async (dir) => {
        await fs.mkdir(`${dir}/${projectName}`, { recursive: true })
        const testFileData = await nodeFs.readFile(
          executorInputPath('router-template-slate.kcl')
        )
        await fs.writeFile(
          `${dir}/${projectName}/main.kcl`,
          new Uint8Array(testFileData)
        )
        await fs.mkdir(`${dir}/${existingProjectName}`, { recursive: true })
        await fs.writeFile(
          `${dir}/${existingProjectName}/main.kcl`,
          new Uint8Array(testFileData)
        )
        await fs.writeFile(
          `${dir}/${existingProjectName}/project.toml`,
          new TextEncoder().encode(`title = "${existingProjectTitle}"\n`)
        )
      })

      // Constants and locators
      const projectHomeLink = page.getByRole('link', {
        name: projectName,
      })
      const commandButton = page.getByRole('button', { name: 'Commands' })
      const commandOption = page.getByRole('option', {
        name: 'rename project',
      })
      const projectNameOption = page.getByRole('option', {
        name: projectName,
      })
      const projectRenamedName = `my_project_after_rename_from_home`
      const commandContinueButton = page.getByRole('button', {
        name: 'Continue',
      })
      const toastMessage = page.getByText(`Successfully renamed`)

      await test.step(`Setup`, async () => {
        await page.setBodyDimensions({ width: 1200, height: 500 })
        await homePage.projectsLoaded()
        await expect(projectHomeLink).toBeVisible()
      })

      await test.step(`Run rename command via command palette`, async () => {
        await commandButton.click()
        await commandOption.click()
        await projectNameOption.click()

        // Fill in the new project name
        const newNameInput = page.getByTestId('cmd-bar-arg-value')
        await expect(newNameInput).toBeVisible()
        await newNameInput.fill(existingProjectTitle)
        await commandContinueButton.click()
        await expect(
          page.getByText(
            `Project with title "${existingProjectTitle}" already exists`
          )
        ).toBeVisible()
        await expect(newNameInput).toBeVisible()
        await expect(newNameInput).toHaveValue(existingProjectTitle)
        await expect(
          page.getByText('Failed to execute command: Rename project')
        ).not.toBeVisible()

        await newNameInput.fill(projectRenamedName)

        await expect(commandContinueButton).toBeVisible()
        await commandContinueButton.click()

        await cmdBar.submit()

        await expect(toastMessage).toBeVisible()
      })

      await test.step(`Check the project was renamed`, async () => {
        await expect(
          page.getByRole('link', { name: projectRenamedName })
        ).toBeVisible()
        await expect(projectHomeLink).not.toBeVisible()
        await page.reload()
        await homePage.projectsLoaded()
        await expect(
          page.getByRole('link', { name: projectRenamedName })
        ).toBeVisible()
        await expect(
          page.getByRole('link', { name: existingProjectTitle })
        ).toBeVisible()
      })
    }
  )
  // Keep account projects out of the browser's library scan before Home loads.
  const localLibraryTest = test.extend({
    context: async ({ context, tronApp }, provide) => {
      if (!tronApp) await mockCloudStorage(context, { startEmpty: true })
      await provide(context)
    },
  })
  localLibraryTest(
    'Rename a project from another library',
    { tag: '@web' },
    async ({ page, homePage, cmdBar, fs, folderSetupFn }) => {
      const projectTitle = 'Cross-library rename fixture'
      const updatedTitle = 'Renamed client project fixture'
      const libraries: ProjectLibrarySetting[] = []
      await folderSetupFn(async (dir) => {
        libraries.push(
          { title: 'Local Projects', path: dir, type: 'directory' },
          {
            title: 'Client Projects',
            path: await fs.resolve(dir, '..', 'client-projects'),
            type: 'directory',
          }
        )
        for (const library of libraries) {
          const projectPath = await fs.join(library.path, 'bracket')
          await fs.mkdir(projectPath, { recursive: true })
          await fs.writeFile(
            await fs.join(projectPath, 'main.kcl'),
            new TextEncoder().encode('@settings(kclVersion = 2.0)\npart = 1\n')
          )
          await fs.writeFile(
            await fs.join(projectPath, 'project.toml'),
            new TextEncoder().encode(`title = "${projectTitle}"\n`)
          )
        }
      })
      await homePage.projectsLoaded()
      await page.evaluate((libraries) => {
        window.app.settings.actor.send({
          type: 'set.app.libraries',
          data: { level: 'user', value: libraries },
        })
      }, libraries)
      await homePage.goToHomePageFromModeling()
      await expect(
        page.getByRole('heading', { name: 'Project Libraries', exact: true })
      ).toBeVisible()
      await expect(
        homePage.projectCardTitle.filter({ hasText: projectTitle })
      ).toHaveCount(2)

      await page.getByRole('button', { name: 'Commands' }).click()
      await page.getByRole('option', { name: 'rename project' }).click()
      await expect(
        page.getByRole('option', { name: `${projectTitle} Local Projects` })
      ).toBeVisible()
      const clientOption = page.getByRole('option', {
        name: `${projectTitle} Client Projects`,
      })
      await expect(clientOption).toBeVisible()
      await cmdBar.currentArgumentInput.fill('Client Projects')
      await expect(cmdBar.cmdBarElement.getByRole('option')).toHaveCount(1)
      await clientOption.click()
      await expect(cmdBar.currentArgumentInput).toHaveValue(projectTitle)
      await cmdBar.currentArgumentInput.fill(updatedTitle)
      await page.getByRole('button', { name: 'Continue' }).click()
      await cmdBar.submit()

      await expect(page.getByText('Successfully renamed')).toBeVisible()
      await expect(
        page.getByRole('heading', {
          name: updatedTitle,
          exact: true,
        })
      ).toBeVisible()
      await expect(
        page.getByRole('heading', { name: projectTitle, exact: true })
      ).toBeVisible()
      const originalProjectToml = await fs.readFile(
        await fs.join(libraries[0].path, 'bracket', 'project.toml')
      )
      expect(new TextDecoder().decode(originalProjectToml)).toContain(
        `title = "${projectTitle}"`
      )
    }
  )

  test(`Delete from home page`, async ({
    context,
    page,
    scene,
    cmdBar,
    fs,
    folderSetupFn,
  }, testInfo) => {
    const projectName = `my_project_to_delete`
    await folderSetupFn(async (dir) => {
      await fs.mkdir(`${dir}/${projectName}`, { recursive: true })
      const testFileData = await nodeFs.readFile(
        'rust/kcl-lib/e2e/executor/inputs/router-template-slate.kcl'
      )
      await fs.writeFile(
        `${dir}/${projectName}/main.kcl`,
        new Uint8Array(testFileData)
      )
    })

    // Constants and locators
    const projectHomeLink = page.getByTestId('project-link')
    const commandButton = page.getByRole('button', { name: 'Commands' })
    const commandOption = page.getByRole('option', {
      name: 'delete project',
    })
    const projectNameOption = page.getByRole('option', { name: projectName })
    const commandWarning = page.getByText('Are you sure you want to delete?')
    const toastMessage = page.getByText(`Successfully deleted`)
    const noProjectsMessage = page.getByText('No projects found')

    await test.step(`Setup`, async () => {
      await page.setBodyDimensions({ width: 1200, height: 500 })
      page.on('console', console.log)
      await expect(projectHomeLink).toBeVisible()
    })

    await test.step(`Run delete command via command palette`, async () => {
      await commandButton.click()
      await commandOption.click()

      await projectNameOption.click()

      await expect(commandWarning).toBeVisible()
      await cmdBar.submit()

      await expect(toastMessage).toBeVisible()
    })

    await test.step(`Check the project was deleted`, async () => {
      await expect(projectHomeLink).not.toBeVisible()
      await new HomePageFixture(page).projectsLoaded()
      await expect(noProjectsMessage).toBeVisible()
    })
  })
  test('Create a new project with a colliding name', async ({
    context,
    homePage,
    toolbar,
    fs,
    folderSetupFn,
  }) => {
    const projectName = 'test-project'
    await test.step('Setup', async () => {
      await folderSetupFn(async (dir) => {
        const projectDir = path.join(dir, projectName)
        await fs.mkdir(projectDir, { recursive: true })
        const testFileData = await nodeFs.readFile(
          executorInputPath('router-template-slate.kcl')
        )
        await fs.writeFile(
          path.join(projectDir, 'main.kcl'),
          new Uint8Array(testFileData)
        )
      })
      await homePage.expectState({
        projectCards: [
          {
            title: projectName,
            fileCount: 1,
          },
        ],
        sortBy: 'last-modified-desc',
      })
    })

    await test.step('Create a new project with the same name', async () => {
      await homePage.createAndGoToProject(projectName)
      await toolbar.logoLink.click()
    })

    await test.step('Check the project was created with a non-colliding name', async () => {
      await homePage.expectState({
        projectCards: [
          {
            title: `${projectName}-1`,
            fileCount: 1,
          },
          {
            title: projectName,
            fileCount: 1,
          },
        ],
        sortBy: 'last-modified-desc',
      })
    })

    await test.step('Create another project with the same name', async () => {
      await homePage.createAndGoToProject(projectName)
      await toolbar.logoLink.click()
    })

    await test.step('Check the second project was created with a non-colliding name', async () => {
      await homePage.expectState({
        projectCards: [
          {
            title: `${projectName}-2`,
            fileCount: 1,
          },
          {
            title: `${projectName}-1`,
            fileCount: 1,
          },
          {
            title: projectName,
            fileCount: 1,
          },
        ],
        sortBy: 'last-modified-desc',
      })
    })
  })
})

test(
  `Create a few projects using the default project name`,
  { tag: '@desktop' },
  async ({ homePage, toolbar }) => {
    for (let i = 0; i < 12; i++) {
      await test.step(`Create project ${i}`, async () => {
        await homePage.expectState({
          projectCards: Array.from({ length: i }, (_, i) => ({
            title: i === 0 ? 'untitled' : `untitled-${i}`,
            fileCount: 1,
          })).toReversed(),
          sortBy: 'last-modified-desc',
        })
        await homePage.createAndGoToProject()
        await toolbar.logoLink.click()
      })
    }
  }
)

test(
  'project title case sensitive duplication',
  { tag: '@desktop' },
  async ({ homePage, page, scene, cmdBar, toolbar, folderSetupFn }) => {
    await test.step('Create project "test" and add KCL', async () => {
      await homePage.createAndGoToProject('test')
      await scene.settled()
    })

    await test.step('Return to dashboard', async () => {
      await toolbar.logoLink.click()
    })

    await test.step('Create project "Test" and open it', async () => {
      await homePage.createAndGoToProject('Test')
      await scene.settled()
    })

    await test.step('Verify duplicate resolves to "Test-1" on dashboard', async () => {
      await toolbar.logoLink.click()
      await homePage.expectState({
        projectCards: [
          { title: 'Test-1', fileCount: 1 },
          { title: 'test', fileCount: 1 },
        ],
        sortBy: 'last-modified-desc',
      })
    })
  }
)

test(
  'File in the file pane should open with a single click',
  { tag: '@desktop' },
  async (
    {
      context,
      homePage,
      page,
      scene,
      toolbar,
      fs,
      folderSetupFn,
      editor: editorFixture,
      fileTree,
    },
    testInfo
  ) => {
    const projectName = 'router-template-slate'
    await folderSetupFn(async (dir) => {
      await fs.mkdir(`${dir}/${projectName}`, { recursive: true })
      const testFileData = await nodeFs.readFile(
        executorInputPath('router-template-slate.kcl')
      )
      await fs.writeFile(
        `${dir}/${projectName}/main.kcl`,
        new Uint8Array(testFileData)
      )
      const testFileData2 = await nodeFs.readFile(
        executorInputPath('focusrite_scarlett_mounting_bracket.kcl')
      )
      await fs.writeFile(
        `${dir}/${projectName}/otherThingToClickOn.kcl`,
        new Uint8Array(testFileData2)
      )
    })

    await page.setBodyDimensions({ width: 1200, height: 500 })

    page.on('console', console.log)

    await page.getByText(projectName).click()
    await scene.waitForSketchButtonEnabled()

    await expect(editorFixture.codeContent).toContainText('routerDiameter')
    await expect(editorFixture.codeContent).toContainText('templateGap')
    await expect(editorFixture.codeContent).toContainText('minClampingDistance')

    await fileTree.openPane()
    await fileTree.openFile('otherThingToClickOn.kcl')

    await expect(editorFixture.codeContent).toContainText(
      'A mounting bracket for the Focusrite Scarlett Solo audio interface'
    )
  }
)

test(
  'An earlier docs folder does not hide nested KCL files or create main.kcl',
  {
    tag: '@desktop',
  },
  async (
    {
      scene,
      homePage,
      cmdBar,
      context,
      page,
      fs,
      folderSetupFn,
      fileTree: fileTreeFixture,
    },
    testInfo
  ) => {
    let testDir: string | undefined
    await folderSetupFn(async (dir) => {
      const docs = path.join(dir, 'router-template-slate', 'docs')
      await fs.mkdir(docs, { recursive: true })
      await fs.writeFile(
        path.join(docs, 'README.md'),
        new TextEncoder().encode('# Project notes')
      )
      await fs.mkdir(path.join(dir, 'router-template-slate', 'nested'), {
        recursive: true,
      })
      const testFileData2 = await nodeFs.readFile(
        executorInputPath('focusrite_scarlett_mounting_bracket.kcl')
      )
      await fs.writeFile(
        path.join(dir, 'router-template-slate', 'nested', 'bracket.kcl'),
        new Uint8Array(testFileData2)
      )

      const testFileData = await nodeFs.readFile(
        executorInputPath('router-template-slate.kcl')
      )
      await fs.writeFile(
        path.join(dir, 'router-template-slate', 'nested', 'slate.kcl'),
        new Uint8Array(testFileData)
      )

      testDir = dir
    })

    await page.setBodyDimensions({ width: 1200, height: 500 })

    page.on('console', console.log)

    await test.step('Open the project', async () => {
      await homePage.openProject('router-template-slate')
      await scene.settled()
    })

    // At this window size the project card can leave the pointer over the
    // warning count, whose tooltip covers the Project Files button.
    await page.mouse.move(0, 0)
    await expect(
      page.getByRole('tooltip').filter({ hasText: 'Warning' })
    ).toBeHidden()
    await fileTreeFixture.openPane()

    // Find the current file
    const filesPane = paneRegion(page, 'files')
    // Open the directory
    const nestedFolder = filesPane
      .getByTestId('file-pane-scroll-container')
      .getByRole('treeitem', { name: 'nested', exact: true })
    if ((await nestedFolder.getAttribute('aria-expanded')) !== 'true') {
      await nestedFolder.click()
    }
    // See the bracket
    await expect(filesPane.getByText('bracket.kcl')).toBeVisible()

    // Existing KCL is used without creating an entrypoint anywhere.
    expect(testDir).toBeDefined()
    if (testDir !== undefined) {
      await expect(
        fs.stat(
          path.join(testDir, 'router-template-slate', 'nested', 'main.kcl')
        )
      ).rejects.toThrow()
      await expect(
        fs.stat(path.join(testDir, 'router-template-slate', 'docs', 'main.kcl'))
      ).rejects.toThrow()
      await expect(
        fs.stat(path.join(testDir, 'router-template-slate', 'main.kcl'))
      ).rejects.toThrow()
    }
  }
)

test(
  'Deleting projects, can delete individual project, can still create projects after deleting all',
  {
    tag: '@desktop',
  },
  async ({ context, page, fs, folderSetupFn }, testInfo) => {
    const projectData = [
      ['router-template-slate', 'cylinder.kcl'],
      ['bracket', 'focusrite_scarlett_mounting_bracket.kcl'],
      ['lego', 'lego.kcl'],
    ]

    await folderSetupFn(async (dir) => {
      // Do these serially to ensure the order is correct
      for (const [name, file] of projectData) {
        await fs.mkdir(path.join(dir, name), { recursive: true })
        const testFileData = await nodeFs.readFile(executorInputPath(file))
        await fs.writeFile(
          path.join(dir, name, `main.kcl`),
          new Uint8Array(testFileData)
        )
        // Wait 1s between each project to ensure the order is correct
        await new Promise((r) => setTimeout(r, 1_000))
      }
    })
    await page.setBodyDimensions({ width: 1200, height: 500 })
    page.on('console', console.log)

    await test.step('delete the middle project, i.e. the bracket project', async () => {
      await clickProjectCardContextMenuItem(page, 'bracket', 'delete')

      await expect(page.getByText('This will permanently delete')).toBeVisible()

      await page.getByTestId('delete-confirmation').click()

      await expect(page.getByText('Successfully deleted')).toBeVisible()
      await expect(page.getByText('Successfully deleted')).not.toBeVisible()

      await expect(page.getByText('bracket')).not.toBeVisible()
    })

    await test.step('Now that the middle project is deleted, check the other projects are still there', async () => {
      await expect(page.getByText('router-template-slate')).toBeVisible()
      await expect(page.getByText('lego')).toBeVisible()
    })

    await test.step('delete other two projects', async () => {
      await clickProjectCardContextMenuItem(
        page,
        'router-template-slate',
        'delete'
      )
      await page.getByTestId('delete-confirmation').click()

      await clickProjectCardContextMenuItem(page, 'lego', 'delete')
      await page.getByTestId('delete-confirmation').click()
    })

    await test.step('Check that the home page is empty', async () => {
      await expect(page.getByText('No projects found')).toBeVisible()
    })

    await test.step('Check we can still create a project', async () => {
      await createProject({ name: 'new-project', page, returnHome: true })
      await expect(
        page.getByTestId('project-link').filter({ hasText: 'new-project' })
      ).toBeVisible()
    })
  }
)

test(
  'Can load a file with CRLF line endings',
  {
    tag: '@desktop',
  },
  async (
    { context, page, scene, cmdBar, editor, fs, folderSetupFn },
    testInfo
  ) => {
    await folderSetupFn(async (dir) => {
      const routerTemplateDir = path.join(dir, 'router-template-slate')
      await fs.mkdir(routerTemplateDir, { recursive: true })
      const testFileData = await nodeFs.readFile(
        executorInputPath('router-template-slate.kcl'),
        { encoding: 'utf-8' }
      )
      // Replace both \r optionally so we don't end up with \r\r\n
      const fileWithCRLF = testFileData.replace(/\r?\n/g, '\r\n')
      await fs.writeFile(
        path.join(routerTemplateDir, 'main.kcl'),
        new TextEncoder().encode(fileWithCRLF)
      )
    })
    await page.setBodyDimensions({ width: 1200, height: 500 })

    await page.getByText('router-template-slate').click()
    await editor.expectEditor.toContain('routerDiameter', { timeout: 15_000 })
    await scene.settled()

    await editor.expectEditor.toContain('templateGap')
    await editor.expectEditor.toContain('minClampingDistance')
  }
)

test(
  'Can sort projects on home page',
  {
    tag: '@desktop',
  },
  async ({ page, homePage, fs, folderSetupFn }) => {
    const projectData = [
      ['router-template-slate', 'cylinder.kcl'],
      ['bracket', 'focusrite_scarlett_mounting_bracket.kcl'],
      ['lego', 'lego.kcl'],
    ]

    await folderSetupFn(async (dir) => {
      // Do these serially to ensure the order is correct
      for (const [name, file] of projectData) {
        await fs.mkdir(path.join(dir, name), { recursive: true })
        const testFileData = await nodeFs.readFile(executorInputPath(file))
        await fs.writeFile(
          path.join(dir, name, `main.kcl`),
          new Uint8Array(testFileData)
        )

        // Wait 1s between each project to ensure the order is correct
        await new Promise((r) => setTimeout(r, 1_000))
      }
    })
    await page.setBodyDimensions({ width: 1200, height: 500 })
    await homePage.projectsLoaded()

    const getAllProjects = () => page.getByTestId('project-link').all()

    await test.step('should be sorted by modified initially', async () => {
      await homePage.expectSortBy('last-modified-desc')
      await expect(homePage.sortBySelect).toHaveValue('recent')
    })

    const projectNamesOrderedByModified = [
      'lego',
      'bracket',
      'router-template-slate',
    ]
    await test.step('Check the order of the projects is correct', async () => {
      for (const [index, projectLink] of (await getAllProjects()).entries()) {
        await expect(projectLink).toContainText(
          projectNamesOrderedByModified[index]
        )
      }
    })

    await test.step('Reverse modified order', async () => {
      await homePage.setSortBy('last-modified-asc')
    })

    await test.step('Check the order of the projects is has reversed', async () => {
      for (const [index, projectLink] of (await getAllProjects()).entries()) {
        await expect(projectLink).toContainText(
          [...projectNamesOrderedByModified].reverse()[index]
        )
      }
    })

    await test.step('Change order to by name', async () => {
      await homePage.setSortBy('name-desc')
      await expect(homePage.sortBySelect).toHaveValue('name')
    })

    const projectNamesOrderedByName = [
      'bracket',
      'lego',
      'router-template-slate',
    ]
    await test.step('Check the order of the projects is by name', async () => {
      for (const [index, projectLink] of (await getAllProjects()).entries()) {
        await expect(projectLink).toContainText(
          projectNamesOrderedByName[index]
        )
      }
    })

    await test.step('Reverse name order', async () => {
      await homePage.setSortBy('name-asc')
    })

    await test.step('Check the order of the projects is by name reversed', async () => {
      for (const [index, projectLink] of (await getAllProjects()).entries()) {
        await expect(projectLink).toContainText(
          [...projectNamesOrderedByName].reverse()[index]
        )
      }
    })
  }
)

// desktop-only reason: changing roots in OPFS is not a thing.
test(
  'You can change the root projects directory and nothing is lost',
  {
    tag: '@desktop',
  },
  async ({ page, tronApp, homePage, folderSetupFn }, testInfo) => {
    if (!tronApp) throwTronAppMissing()

    await folderSetupFn(async (dir) => {
      await Promise.all([
        nodeFs.mkdir(`${dir}/router-template-slate`, { recursive: true }),
        nodeFs.mkdir(`${dir}/bracket`, { recursive: true }),
      ])
      await Promise.all([
        nodeFs.copyFile(
          executorInputPath('router-template-slate.kcl'),
          `${dir}/router-template-slate/main.kcl`
        ),
        nodeFs.copyFile(
          executorInputPath('focusrite_scarlett_mounting_bracket.kcl'),
          `${dir}/bracket/main.kcl`
        ),
      ])
    })
    await page.setBodyDimensions({ width: 1200, height: 500 })

    // we'll grab this from the settings on screen before we switch
    let originalProjectDirName: string
    const newProjectDirName = testInfo.outputPath(
      'electron-test-projects-dir-2'
    )
    if (nodeFsSync.existsSync(newProjectDirName)) {
      await nodeFs.rm(newProjectDirName, { recursive: true })
    }

    await homePage.projectsLoaded()

    await test.step('We can change the root project directory', async () => {
      await homePage.goToHomePageFromModeling()
      await page
        .getByRole('region', { name: 'Local Libraries' })
        .getByRole('link', { name: 'Manage in Settings' })
        .click()

      await expect(page.getByTestId('project-directory-button')).toBeVisible()
      originalProjectDirName = await page
        .getByTestId('project-directory-input')
        .inputValue()

      const handleFile = tronApp.electron.evaluate(
        async ({ dialog }, filePaths) => {
          dialog.showOpenDialog = () =>
            Promise.resolve({ canceled: false, filePaths })
        },
        [newProjectDirName]
      )
      await page.getByTestId('project-directory-button').click()
      await handleFile

      await expect
        .poll(() => page.getByTestId('project-directory-input').inputValue())
        .toContain(newProjectDirName)

      await page.getByTestId('settings-close-button').click()

      await homePage.projectsLoaded()

      await expect(page.getByText('No projects found')).toBeVisible()
      await createProject({ name: 'project-000', page, returnHome: true })
      await expect(
        page.getByTestId('project-link').filter({ hasText: 'project-000' })
      ).toBeVisible()
    })

    await test.step('We can change back to the original root project directory', async () => {
      await homePage.projectsLoaded()
      await expect(
        page.getByTestId('project-directory-settings-link')
      ).toBeVisible()

      await page.getByTestId('project-directory-settings-link').click()

      const handleFile = tronApp.electron.evaluate(
        async ({ dialog }, filePaths) => {
          dialog.showOpenDialog = () =>
            Promise.resolve({ canceled: false, filePaths })
        },
        [originalProjectDirName]
      )
      await expect(page.getByTestId('project-directory-button')).toBeVisible()

      await page.getByTestId('project-directory-button').click()
      await handleFile

      await expect(page.getByTestId('project-directory-input')).toHaveValue(
        originalProjectDirName
      )

      await page.getByTestId('settings-close-button').click()
      await homePage.projectsLoaded()

      await expect(page.getByText('bracket')).toBeVisible()
      await expect(page.getByText('router-template-slate')).toBeVisible()
    })
  }
)

test(
  'Search projects on desktop home',
  {
    tag: '@desktop',
  },
  async ({ page, fs, folderSetupFn, homePage }) => {
    const projectData = [
      ['basic bracket', 'focusrite_scarlett_mounting_bracket.kcl'],
      ['basic-cube', 'basic_fillet_cube_end.kcl'],
      ['basic-cylinder', 'cylinder.kcl'],
      ['router-template-slate', 'router-template-slate.kcl'],
      ['Ancient Temple Block', 'lego.kcl'],
    ]
    await folderSetupFn(async (dir) => {
      // Do these serially to ensure the order is correct
      for (const [name, file] of projectData) {
        await fs.mkdir(path.join(dir, name), { recursive: true })
        const testFileData = await nodeFs.readFile(executorInputPath(file))
        await fs.writeFile(
          path.join(dir, name, `main.kcl`),
          new Uint8Array(testFileData)
        )
      }
    })
    await page.setBodyDimensions({ width: 1200, height: 500 })

    await homePage.projectsLoaded()

    // Our locator constants
    const searchInput = page.getByPlaceholder('Search projects')
    const projectLinks = page.getByTestId('project-link')

    await test.step('Search for "basi"', async () => {
      await searchInput.fill('basi')
      await expect(projectLinks).toHaveCount(3)

      // Check each of the "basi" projects are visible
      for (const [name] of projectData.slice(0, 3)) {
        await expect(page.getByText(name)).toBeVisible()
      }
    })

    await test.step('Clear search to see all projects', async () => {
      await searchInput.fill('')
      await expect(projectLinks).toHaveCount(projectData.length)
    })

    await test.step('Search for "templ"', async () => {
      await searchInput.fill('templ')
      await expect(projectLinks).toHaveCount(2)

      // Check the "*templ*" project is visible
      for (const [name] of projectData.slice(-2)) {
        await expect(page.getByText(name)).toBeVisible()
      }
    })
  }
)

test(
  'file pane is scrollable when there are many files',
  {
    tag: '@desktop',
  },
  async (
    {
      scene,
      cmdBar,
      context,
      page,
      fs,
      folderSetupFn,
      fileTree: fileTreeFixture,
    },
    testInfo
  ) => {
    await folderSetupFn(async (dir) => {
      const testDir = path.join(dir, 'testProject')
      await fs.mkdir(testDir, { recursive: true })
      const fileNames = [
        'angled_line.kcl',
        'basic_fillet_cube_close_opposite.kcl',
        'basic_fillet_cube_end.kcl',
        'basic_fillet_cube_next_adjacent.kcl',
        'basic_fillet_cube_previous_adjacent.kcl',
        'basic_fillet_cube_start.kcl',
        'broken-code-test.kcl',
        'circular_pattern3d_a_pattern.kcl',
        'close_arc.kcl',
        'computed_var.kcl',
        'cube-embedded.gltf',
        'cube.bin',
        'cube.glb',
        'cube.gltf',
        'cube.kcl',
        'cube.mtl',
        'cube.obj',
        'cylinder.kcl',
        'dimensions_match.kcl',
        'extrude-custom-plane.kcl',
        'extrude-inside-fn-with-tags.kcl',
        'fillet-and-shell.kcl',
        'focusrite_scarlett_mounting_bracket.kcl',
        'function_sketch.kcl',
        'function_sketch_with_position.kcl',
        'global-tags.kcl',
        'helix_defaults.kcl',
        'helix_defaults_negative_extrude.kcl',
        'helix_with_length.kcl',
        'kittycad_svg.kcl',
        'lego.kcl',
        'lsystem.kcl',
        'math.kcl',
        'member_expression_sketch.kcl',
        'mike_stress_test.kcl',
        'negative_args.kcl',
        'order-sketch-extrude-in-order.kcl',
        'order-sketch-extrude-out-of-order.kcl',
        'parametric.kcl',
        'parametric_with_tan_arc.kcl',
        'pattern_vase.kcl',
        'pentagon_fillet_sugar.kcl',
        'pipe_as_arg.kcl',
        'riddle.kcl',
        'riddle_small.kcl',
        'router-template-slate.kcl',
        'scoped-tags.kcl',
        'server-rack-heavy.kcl',
        'server-rack-lite.kcl',
        'sketch_on_face.kcl',
        'sketch_on_face_circle_tagged.kcl',
        'sketch_on_face_end.kcl',
        'sketch_on_face_end_negative_extrude.kcl',
        'sketch_on_face_start.kcl',
        'tan_arc_x_line.kcl',
        'tangential_arc.kcl',
      ]
      const simulationTestNames = new Set([
        'close_arc',
        'dimensions_match',
        'extrude_custom_plane',
        'extrude_inside_fn_with_tags',
        'global_tags',
        'helix_defaults',
        'helix_defaults_negative_extrude',
        'helix_with_length',
        'lsystem',
        'member_expression_sketch',
        'negative_args',
        'order_sketch_extrude_in_order',
        'order_sketch_extrude_out_of_order',
        'pattern_vase',
        'scoped_tags',
      ])
      for (const fileName of fileNames) {
        const testName = path.basename(fileName, '.kcl').replaceAll('-', '_')
        const inputPath = simulationTestNames.has(testName)
          ? path.join('rust', 'kcl-lib', 'tests', testName, 'input.kcl')
          : executorInputPath(fileName)
        const testFileData = await nodeFs.readFile(inputPath)
        await fs.writeFile(
          path.join(testDir, fileName),
          new Uint8Array(testFileData)
        )
      }
    })

    await page.setBodyDimensions({ width: 1200, height: 500 })

    page.on('console', console.log)

    await test.step('setup, open file pane', async () => {
      await page.getByText('testProject').click()

      await scene.settled()

      await fileTreeFixture.openPane()
    })

    await test.step('check the last file is out of view initially, and can be scrolled to', async () => {
      const element = fileTreeFixture.file('tangential_arc.kcl')
      const container = page.getByTestId('file-pane-scroll-container')

      expect(await isOutOfViewInScrollContainer(element, container)).toBe(true)
      await element.scrollIntoViewIfNeeded()
      expect(await isOutOfViewInScrollContainer(element, container)).toBe(false)
    })
  }
)

test(
  'select all in code editor does not actually select all, just what is visible (regression)',
  {
    tag: '@desktop',
  },
  async ({ page, fs, folderSetupFn, editor: editorFixture, homePage }) => {
    await folderSetupFn(async (dir) => {
      // rust/kcl-lib/e2e/executor/inputs/mike_stress_test.kcl
      const name = 'mike_stress_test'
      const testDir = path.join(dir, name)
      await fs.mkdir(testDir, { recursive: true })
      const testFileData = await nodeFs.readFile(
        executorInputPath(`${name}.kcl`)
      )
      await fs.writeFile(
        path.join(testDir, 'main.kcl'),
        new Uint8Array(testFileData)
      )
    })

    await page.setBodyDimensions({ width: 1200, height: 500 })

    await homePage.openProject('mike_stress_test')

    await test.step('select all in code editor, check its length', async () => {
      await editorFixture.openPane()
      await expect(editorFixture.codeContent).toContainText('line(')
      await editorFixture.codeContent.focus()
      await page.keyboard.down('ControlOrMeta')
      await page.keyboard.press('KeyA')
      await page.keyboard.up('ControlOrMeta')

      // check the length of the selected text
      const selectedText = await page.evaluate(() => {
        const selection = window.getSelection()
        return selection ? selection.toString() : ''
      })
      // even though if the user copied the text into their clipboard they would get the full text
      // it seems that the selection is limited to what is visible
      // we just want to check we did select something, and later we've verify it's empty
      expect(selectedText.length).toBeGreaterThan(10)
    })

    await test.step('delete all the text, select again and verify there are no characters left', async () => {
      await page.keyboard.press('Backspace')

      await page.keyboard.down('ControlOrMeta')
      await page.keyboard.press('KeyA')
      await page.keyboard.up('ControlOrMeta')

      // check the length of the selected text
      const selectedText = await page.evaluate(() => {
        const selection = window.getSelection()
        return selection ? selection.toString() : ''
      })
      expect(selectedText.length).toBe(0)
      await expect(editorFixture.codeContent).toHaveText('')
    })
  }
)

test(
  'Settings persist across restarts',
  {
    tag: '@desktop',
  },
  async ({ page, toolbar }, testInfo) => {
    await test.step('We can change a user setting like theme', async () => {
      await page.setBodyDimensions({ width: 1200, height: 500 })

      page.on('console', console.log)

      await toolbar.userSidebarButton.click()

      await page.getByTestId('user-settings').click()

      await page
        .getByTestId('app-theme')
        .getByRole('radio', { name: 'Light' })
        .check()
      await expect(
        page.getByTestId('app-theme').getByRole('radio', { name: 'Light' })
      ).toBeChecked()

      await page.waitForFunction(
        () =>
          window.app.settings.actor.getSnapshot().matches('idle') &&
          window.app.settings.get().app.theme.user === 'light'
      )
    })

    await test.step('Starting the app again and we can see the same theme', async () => {
      await page.reload()
      await page.setBodyDimensions({ width: 1200, height: 500 })

      page.on('console', console.log)
      await expect(
        page.getByTestId('app-theme').getByRole('radio', { name: 'Light' })
      ).toBeChecked()
    })
  }
)

// Desktop-only because browser uses UTF-16 for text encoding so shit's a bit
// fucked when trying to mix them. I (lee) mainly care it works on desktop.
test(
  'project name with foreign characters should open',
  { tag: '@desktop' },
  async ({ context, page, cmdBar, scene, homePage, fs, folderSetupFn }) => {
    const projectName = 'にゅにゅ'
    await folderSetupFn(async (dir) => {
      const bracketDir = path.join(dir, projectName)
      await fs.mkdir(bracketDir, { recursive: true })
      console.log('READDIR', await fs.readdir(dir))
      const testFileData = await nodeFs.readFile(
        executorInputPath('cylinder-inches.kcl')
      )
      const finalPath = path.join(bracketDir, 'main.kcl')
      await fs.writeFile(finalPath, new Uint8Array(testFileData))
    })

    await homePage.openProject(projectName)
    await scene.settled()
  }
)

test(
  'import from nested directory',
  { tag: ['@desktop', '@windows', '@macos'] },
  async ({
    homePage,
    scene,
    cmdBar,
    context,
    page,
    editor,
    fs,
    folderSetupFn,
  }) => {
    const lineOfKcl = runningOnWindows()
      ? `import 'nested\\main.kcl' as thing`
      : `import 'nested/main.kcl' as thing`
    await folderSetupFn(async (dir) => {
      const bracketDir = path.join(dir, 'bracket')
      await fs.mkdir(bracketDir, { recursive: true })
      const nestedDir = path.join(bracketDir, 'nested')
      await fs.mkdir(nestedDir, { recursive: true })

      const testFileData = await nodeFs.readFile(
        executorInputPath('cylinder-inches.kcl')
      )
      await fs.writeFile(
        path.join(nestedDir, 'main.kcl'),
        new Uint8Array(testFileData)
      )

      await fs.writeFile(
        path.join(bracketDir, 'main.kcl'),
        new TextEncoder().encode(`${lineOfKcl}\n\nthing`)
      )
    })

    await test.step('Opening the bracket project should load the stream', async () => {
      // expect to see the text bracket
      await homePage.openProject('bracket')
      await scene.settled()

      await editor.expectState({
        activeLines: [lineOfKcl],
        diagnostics: [],
        highlightedCode: '',
      })
    })
  }
)

test.describe('Project id', { tag: '@desktop' }, () => {
  // Should work on both web and desktop.
  test('is created on new project', async ({
    page,
    context,
    homePage,
    folderSetupFn,
  }, testInfo) => {
    const { dir } = await folderSetupFn(async () => {})
    await page.setBodyDimensions({ width: 1200, height: 500 })
    await createProject({ name: 'new-project', page, returnHome: true })
    await homePage.goToModelingScene()

    await test.step('Open the project settings modal', async () => {
      await page
        .getByTestId('app-header-project-name')
        .click({ button: 'right' })
      await page.getByRole('button', { name: 'Project settings' }).click()
      await expect(page.getByRole('radio', { name: 'Project' })).toBeChecked()
      await expect(page.getByTestId('project-id')).toHaveCount(0)
    })

    await test.step('Check project id is not the NIL UUID and not empty', async () => {
      await expect(async () => {
        const settings = tomlToPerProjectSettings(
          await nodeFs.readFile(
            path.join(dir, 'test-project', 'project.toml'),
            'utf8'
          )
        )
        expect(settings.settings?.meta?.id).not.toBe(uuidNIL)
        expect(settings.settings?.meta?.id).toMatch(REGEXP_UUIDV4)
      }).toPass()
    })
  })
  test('is created on existing project without one', async ({
    page,
    context,
    homePage,
    fs,
    folderSetupFn,
  }, testInfo) => {
    const { dir } = await folderSetupFn(async () => {})
    await page.setBodyDimensions({ width: 1200, height: 500 })

    await createProject({ name: 'new-project', page, returnHome: true })
    await homePage.goToModelingScene()

    await test.step('Open the project settings modal', async () => {
      await page
        .getByTestId('app-header-project-name')
        .click({ button: 'right' })
      await page.getByRole('button', { name: 'Project settings' }).click()
      await expect(page.getByRole('radio', { name: 'Project' })).toBeChecked()
      await expect(page.getByTestId('project-id')).toHaveCount(0)
    })

    await test.step('Check project id is not the NIL UUID and not empty', async () => {
      await expect(async () => {
        const settings = tomlToPerProjectSettings(
          await nodeFs.readFile(
            path.join(dir, 'test-project', 'project.toml'),
            'utf8'
          )
        )
        expect(settings.settings?.meta?.id).not.toBe(uuidNIL)
        expect(settings.settings?.meta?.id).toMatch(REGEXP_UUIDV4)
      }).toPass()
    })
  })
})

async function seedProjectFromFixture(
  fs: PromisifiedZooDesignStudioFS,
  projectPath: string,
  fixtureName: string
) {
  await fs.mkdir(projectPath, { recursive: true })
  const data = await nodeFs.readFile(executorInputPath(fixtureName))
  await fs.writeFile(path.join(projectPath, 'main.kcl'), new Uint8Array(data))
}

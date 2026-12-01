import { throwTronAppMissing } from '@e2e/playwright/lib/electron-helpers'
import {
  cacheModelCode,
  cacheSceneReceipt,
  presentedEngineFrame,
  waitForExecutedModel,
} from '@e2e/playwright/lib/cache-model'
import {
  TEST_SETTINGS,
  TEST_SETTINGS_CORRUPTED,
  TEST_SETTINGS_DEFAULT_THEME,
  TEST_SETTINGS_KEY,
} from '@e2e/playwright/storageStates'
import { createProject } from '@e2e/playwright/lib/projectSupport'
import { executorInputPath } from '@e2e/playwright/lib/testPaths'
import {
  settingsToToml,
  tomlToSettings,
} from '@e2e/playwright/lib/settingsSupport'
import { expect, test } from '@e2e/playwright/zoo-test'
import type { UnitLength } from '@kittycad/lib/dist/types/src'
import type { Page } from '@playwright/test'
import {
  PROJECT_SETTINGS_FILE_NAME,
  SETTINGS_FILE_NAME,
} from '@src/lib/constants'
import type { SettingsLevel } from '@src/lib/settings/settingsTypes'
import { Themes } from '@src/lib/theme'
import { isArray, uuidv4 } from '@src/lib/utils'
import * as fsp from 'fs/promises'
import path, { join } from 'path'
import type { PNG } from 'pngjs'

const liveEngineTest = test.extend({ mockApiRoutes: false })

const settingsSwitchTab = (page: Page) => async (tab: 'user' | 'proj') => {
  const projectSettingsTab = page.getByRole('radio', { name: 'Project' })
  const userSettingsTab = page.getByRole('radio', { name: 'User' })
  const settingTheme = page.getByTestId('theme') // user tab only
  switch (tab) {
    case 'user':
      await userSettingsTab.click()
      await expect(settingTheme).toBeVisible()
      break
    case 'proj':
      await projectSettingsTab.click()
      await expect(projectSettingsTab).toBeChecked()
      await expect(settingTheme).toHaveCount(0)
      break
  }
}

test.describe(
  'Testing settings',
  {
    tag: ['@desktop'],
  },
  () => {
    test(
      'Stored settings are validated and fall back to defaults',
      { tag: ['@macos', '@windows', '@localRenderer'] },
      async ({ page, homePage, tronApp }) => {
        if (!tronApp) throwTronAppMissing()

        // Override beforeEach test setup
        // with corrupted settings
        await tronApp.cleanProjectDir(TEST_SETTINGS_CORRUPTED)

        await page.setBodyDimensions({ width: 1200, height: 500 })

        // Check the settings were reset
        const storedSettings = tomlToSettings(
          await page.evaluate(
            ({ settingsKey }) => localStorage.getItem(settingsKey) || '',
            { settingsKey: TEST_SETTINGS_KEY }
          )
        )

        expect(storedSettings.settings?.app?.appearance?.theme).toBe('dark')

        // Check that the invalid settings were changed to good defaults
        expect(storedSettings.settings?.modeling?.base_unit).toBe('in')
        expect(storedSettings.settings?.modeling?.mouse_controls).toBe('zoo')
        // Commenting this out because tests need this to be set to work properly.
        // expect(storedSettings.settings?.app?.project_directory).toBe('')
        const projectSettings = storedSettings.settings?.project
        expect(
          projectSettings &&
            typeof projectSettings === 'object' &&
            !isArray(projectSettings)
            ? projectSettings.default_project_name
            : undefined
        ).toBe('untitled')
      }
    )

    test(
      'Keybindings display the correct hotkey for Command Palette',
      { tag: ['@macos', '@windows', '@localRenderer'] },
      async ({ page, homePage, scene: sceneFixture }) => {
        await page.setBodyDimensions({ width: 1200, height: 500 })
        await homePage.goToModelingScene()
        await sceneFixture.waitForSketchButtonEnabled()

        await test.step('Open keybindings settings', async () => {
          // Open the settings modal with the keyboard shortcut
          await page.keyboard.press('ControlOrMeta+,')

          // Go to Keybindings tab.
          const keybindingsTab = page.getByRole('radio', {
            name: 'Keybindings',
          })
          await keybindingsTab.click()
        })

        // Go to the hotkey for Command Palette.
        const commandPalette = page.getByText('Open command palette')
        await commandPalette.scrollIntoViewIfNeeded()

        const row = page.locator('tr').filter({
          hasText: 'Open command palette',
        })
        const hotkey = row.locator('kbd')
        const text = process.platform === 'darwin' ? 'Command+K' : 'Control+K'
        await expect(hotkey).toHaveText(text)
      }
    )

    test(
      'User settings can be reset',
      { tag: '@localRenderer' },
      async ({ page, homePage, scene, folderSetupFn }) => {
        const settingValues: Record<string, UnitLength> = {
          default: 'mm',
          // Our playwright config sets the user value to `in`
          user: 'in',
          project: 'cm',
        }
        const projectSettings = settingsToToml({
          settings: {
            meta: {
              // BUG: IF YOU DON'T INCLUDE THIS ZOOKEEPER SEEMS TO DELETE YOUR PROJECT SETTINGS FILE NEAT.
              id: uuidv4(),
            },
            modeling: {
              base_unit: settingValues.project,
            },
          },
        })
        let userSettingsPath = ''
        await folderSetupFn(async (dir) => {
          userSettingsPath = path.resolve(dir, '..', SETTINGS_FILE_NAME)
          const testProjectDir = path.join(dir, 'test')
          await Promise.all([fsp.mkdir(testProjectDir, { recursive: true })])
          await Promise.all([
            fsp.writeFile(path.join(testProjectDir, 'main.kcl'), '', 'utf8'),
            fsp.writeFile(
              path.join(testProjectDir, 'project.toml'),
              projectSettings,
              'utf8'
            ),
          ])
        })
        await test.step('Setup', async () => {
          await homePage.openProject('test')
          await scene.connectionEstablished()
        })

        // Selectors and constants
        const resetButton = (level: SettingsLevel) =>
          page.getByRole('button', {
            name: `Reset ${level}-level settings`,
          })
        const settingInput = page.locator('#defaultUnit').getByRole('combobox')

        await test.step(`Open the settings modal`, async () => {
          await page.getByRole('link', { name: 'Settings' }).last().click()
          await expect(
            page.getByRole('heading', { name: 'Settings', exact: true })
          ).toBeVisible()
        })

        await test.step('Check settings initial values', async () => {
          await settingsSwitchTab(page)('proj')
          await settingInput.scrollIntoViewIfNeeded()
          await expect(settingInput).toHaveValue(settingValues.project)

          await settingsSwitchTab(page)('user')
          await expect(settingInput).toHaveValue(settingValues.user)
        })

        await test.step('Reset user settings', async () => {
          // Click the reset settings button.
          await resetButton('user').scrollIntoViewIfNeeded()
          await resetButton('user').click()

          await expect(async () => {
            const stored = tomlToSettings(
              await fsp.readFile(userSettingsPath, 'utf8')
            )
            expect(stored.settings).toBeDefined()
            expect(stored.settings?.modeling?.base_unit).toBeUndefined()
          }).toPass({ timeout: 5_000 })

          // Verify it is now set to the inherited default value
          await settingInput.scrollIntoViewIfNeeded()
          await expect(settingInput).toHaveValue(settingValues.default)

          await test.step('Check that the project settings did not change', async () => {
            await settingsSwitchTab(page)('proj')
            await expect(settingInput).toHaveValue(settingValues.project)
          })
        })
      }
    )

    test(
      'Project settings can be reset',
      { tag: '@localRenderer' },
      async ({ page, homePage, scene, folderSetupFn }) => {
        const settingValues = {
          default: 'mm',
          // Our playwright config sets the user value to `in`
          user: 'in',
          project: 'cm',
        }
        const projectSettings = settingsToToml({
          settings: {
            meta: {
              // BUG: IF YOU DON'T INCLUDE THIS ZOOKEEPER SEEMS TO DELETE YOUR PROJECT SETTINGS FILE NEAT.
              id: uuidv4(),
            },
            modeling: {
              base_unit: 'cm',
            },
          },
        })
        await folderSetupFn(async (dir) => {
          const testProjectDir = path.join(dir, 'test')
          await Promise.all([fsp.mkdir(testProjectDir, { recursive: true })])
          await Promise.all([
            fsp.writeFile(path.join(testProjectDir, 'other.kcl'), '', 'utf8'),
            fsp.writeFile(
              path.join(testProjectDir, 'project.toml'),
              projectSettings,
              'utf8'
            ),
          ])
        })
        await test.step('Setup', async () => {
          await homePage.openProject('test')
          await scene.connectionEstablished()
        })

        // Selectors and constants
        const resetButton = (level: SettingsLevel) =>
          page.getByRole('button', {
            name: `Reset ${level}-level settings`,
          })
        const settingInput = page.locator('#defaultUnit').getByRole('combobox')
        const resetToast = (level: SettingsLevel) =>
          page.getByText(`${level}-level settings were reset`)

        await test.step(`Open the settings modal`, async () => {
          await page.getByRole('link', { name: 'Settings' }).last().click()
          await expect(
            page.getByRole('heading', { name: 'Settings', exact: true })
          ).toBeVisible()
        })

        await test.step('Check settings initial values', async () => {
          await settingsSwitchTab(page)('user')
          await expect(settingInput).toHaveValue(settingValues.user)
          // Verify we're looking at the project-level settings
          await settingsSwitchTab(page)('proj')
          await expect(settingInput).toHaveValue(settingValues.project)
        })

        await test.step('Reset project settings', async () => {
          // Click the reset settings button.
          await resetButton('project').scrollIntoViewIfNeeded()
          await resetButton('project').click()

          await expect(resetToast('project')).toBeVisible()
          await expect(resetToast('project')).not.toBeVisible()

          // Verify it is now set to the inherited user value
          await settingInput.scrollIntoViewIfNeeded()
          await expect(settingInput).toHaveValue(settingValues.user)

          await test.step('Check that the user settings did not change', async () => {
            await settingsSwitchTab(page)('user')
            await expect(settingInput).toHaveValue(settingValues.user)
          })
        })
      }
    )

    test(
      `Load desktop app with no settings file`,
      { tag: ['@macos', '@windows', '@localRenderer'] },
      async ({ page, homePage }, testInfo) => {
        await homePage.projectsLoaded()
        await page.setBodyDimensions({ width: 1200, height: 500 })

        // Selectors and constants
        const errorHeading = page.getByRole('heading', {
          name: 'An unexpected error occurred',
        })
        const projectDirLink = page.getByTestId(
          'project-directory-settings-link'
        )

        // If the app loads without exploding we're in the clear
        await expect(errorHeading).not.toBeVisible()
        await expect(projectDirLink).toBeVisible()
      }
    )

    test(
      `Load desktop app with a settings file, but no project directory setting`,
      { tag: ['@macos', '@windows', '@localRenderer'] },
      async ({ page, tronApp, homePage }) => {
        if (!tronApp) throwTronAppMissing()

        await tronApp.cleanProjectDir({
          modeling: {
            base_unit: 'in',
          },
        })

        await homePage.projectsLoaded()
        await page.setBodyDimensions({ width: 1200, height: 500 })

        // Selectors and constants
        const errorHeading = page.getByRole('heading', {
          name: 'An unexpected error occurred',
        })
        const projectDirLink = page.getByTestId(
          'project-directory-settings-link'
        )

        // If the app loads without exploding we're in the clear
        await expect(errorHeading).not.toBeVisible()
        await expect(projectDirLink).toBeVisible()
      }
    )

    test(
      'project settings reload on external change',
      { tag: ['@macos', '@windows', '@localRenderer'] },
      async ({ page, toolbar, folderSetupFn, homePage }) => {
        const { dir: projectDirName } = await folderSetupFn(async () => {})

        await homePage.projectsLoaded()
        await page.setBodyDimensions({ width: 1200, height: 500 })

        const projectDirLink = page.getByTestId(
          'project-directory-settings-link'
        )

        await test.step('Wait for project view', async () => {
          await expect(projectDirLink).toBeVisible()
        })

        await createProject({ name: 'project-000', page })

        const changeShowDebugPanelFs = async (showPanel: boolean) => {
          const tempSettingsFilePath = join(
            projectDirName,
            'project-000',
            PROJECT_SETTINGS_FILE_NAME
          )
          await fsp.writeFile(
            tempSettingsFilePath,
            settingsToToml({
              settings: {
                debug: {
                  show_panel: showPanel,
                },
                // TODO: make sure this isn't just working around a bug
                // where the existing data wouldn't be preserved?
                meta: {
                  id: '9379bcda-e1e4-4613-851e-a5c4f5c7e83d',
                },
              },
            })
          )
        }

        await test.step('Check the body theme is first starting as we expect', async () => {
          await changeShowDebugPanelFs(false)
          await expect(toolbar.debugPaneBtn).not.toBeAttached()
        })

        await test.step('Check the theme changed', async () => {
          await changeShowDebugPanelFs(true)
          await expect(toolbar.debugPaneBtn).toBeAttached()
        })
      }
    )

    test(
      `Closing settings modal should go back to the original file being viewed`,
      { tag: ['@macos', '@windows', '@localRenderer'] },
      async (
        {
          page,
          folderSetupFn,
          scene: sceneFixture,
          editor: editorFixture,
          fileTree: fileTreeFixture,
        },
        testInfo
      ) => {
        await folderSetupFn(async (dir) => {
          const bracketDir = join(dir, 'project-000')
          await fsp.mkdir(bracketDir, { recursive: true })
          await fsp.copyFile(
            executorInputPath('cube.kcl'),
            join(bracketDir, 'main.kcl')
          )
          await fsp.copyFile(
            executorInputPath('cylinder.kcl'),
            join(bracketDir, '2.kcl')
          )
        })
        const kclCube = await fsp.readFile(
          executorInputPath('cube.kcl'),
          'utf-8'
        )
        const kclCylinder = await fsp.readFile(
          executorInputPath('cylinder.kcl'),
          'utf8'
        )

        await page.setBodyDimensions({ width: 1200, height: 500 })
        page.on('console', console.log)

        await test.step('Precondition: Open to second project file', async () => {
          await expect(page.getByTestId('home-section')).toBeVisible()
          await page.getByText('project-000').click()
          await sceneFixture.waitForSketchButtonEnabled()
          await editorFixture.openPaneAndRevealCode()
          await fileTreeFixture.openPane()
          await editorFixture.expectNormalizedCode(kclCube)

          await fileTreeFixture.selectFile('2.kcl')
          await editorFixture.expectNormalizedCode(kclCylinder)
        })

        const settingsOpenButton = page.getByRole('link', {
          name: 'settings Settings',
        })
        const settingsCloseButton = page.getByTestId('settings-close-button')

        await test.step('Open and close settings', async () => {
          await settingsOpenButton.click()
          await expect(
            page.getByRole('heading', { name: 'Settings', exact: true })
          ).toBeVisible()
          await settingsCloseButton.click()
        })

        await test.step('Postcondition: Same file content is in editor as before settings opened', async () => {
          await editorFixture.expectNormalizedCode(kclCylinder)
        })
      }
    )

    test(
      'Opening and closing settings does not re-execute the code',
      { tag: ['@macos', '@windows', '@localRenderer'] },
      async ({ page, homePage, scene }) => {
        await homePage.goToModelingScene()
        await scene.settled()
        await page.evaluate(() => {
          window.engineCommandManager?.clearCommandLogs()
        })

        await test.step('Open settings, switch tabs and close', async () => {
          // In a file, this link opens settings with ?tab=project, and closing
          // drops the query again. Both used to reopen the project.
          await page.getByRole('link', { name: 'settings Settings' }).click()
          await expect(
            page.getByRole('heading', { name: 'Settings', exact: true })
          ).toBeVisible()
          await settingsSwitchTab(page)('user')
          await page.getByTestId('settings-close-button').click()
          await expect(
            page.getByTestId('settings-dialog-panel')
          ).not.toBeVisible()
          await scene.settled()
        })

        await test.step('Postcondition: The code did not execute again', async () => {
          const executions = await page.evaluate(
            () =>
              window.engineCommandManager?.commandLogs.filter(
                (log) => log.type === 'execution-done'
              ).length
          )
          expect(executions).toBe(0)
        })
      }
    )

    test(
      'Navigating Home while project settings are open lands on Home',
      { tag: ['@macos', '@windows', '@localRenderer'] },
      async ({ page, homePage }) => {
        await homePage.goToModelingScene()

        await test.step('Open project settings', async () => {
          // In a file, this link opens settings with ?tab=project
          await page.getByRole('link', { name: 'settings Settings' }).click()
          await expect(
            page.getByRole('radio', { name: 'Project' })
          ).toBeChecked()
        })

        await test.step('Navigate Home without closing settings', async () => {
          // No UI path does this today, but the e2e fixture's reset does the same
          // hash change. Settings used to cancel it and bounce back to ?tab=user.
          await page.evaluate(() => {
            window.location.hash = '#/home'
          })
          await expect(page.getByTestId('home-section')).toBeVisible()
          await expect(
            page.getByTestId('settings-dialog-panel')
          ).not.toBeVisible()
          await expect(page).not.toHaveURL(/\/file\//)
        })
      }
    )

    test(
      'Changing modeling default unit',
      { tag: ['@macos', '@windows', '@localRenderer'] },
      async ({ page, homePage, scene, folderSetupFn }) => {
        const projectName = 'units-project'
        let projectSettingsPath = ''
        let userSettingsPath = ''
        let mainFilePath = ''

        await test.step(`Test setup`, async () => {
          const projectSettings = settingsToToml({
            settings: {
              meta: {
                id: uuidv4(),
              },
              modeling: {
                base_unit: 'cm',
              },
            },
          })

          await folderSetupFn(async (dir) => {
            const projectDir = path.join(dir, projectName)
            projectSettingsPath = path.join(
              projectDir,
              PROJECT_SETTINGS_FILE_NAME
            )
            userSettingsPath = path.resolve(dir, '..', SETTINGS_FILE_NAME)
            mainFilePath = path.join(projectDir, 'main.kcl')

            await fsp.mkdir(projectDir, { recursive: true })
            await Promise.all([
              fsp.writeFile(
                mainFilePath,
                '@settings(defaultLengthUnit = mm)\n',
                'utf8'
              ),
              fsp.writeFile(projectSettingsPath, projectSettings, 'utf8'),
            ])
          })

          await page.setBodyDimensions({ width: 1200, height: 500 })
          await homePage.openProject(projectName)
          await scene.connectionEstablished()
          await page
            .getByRole('button', { name: 'Start Sketch' })
            .waitFor({ state: 'visible' })
        })

        // Selectors and constants
        const userSettingsTab = page.getByRole('radio', { name: 'User' })
        const projectSettingsTab = page.getByRole('radio', { name: 'Project' })
        const defaultUnitInput = page.getByTestId('modeling-defaultUnit')
        const persistedUnit = async (settingsPath: string) => {
          const storedSettings = tomlToSettings(
            await fsp.readFile(settingsPath, 'utf8')
          )
          return storedSettings.settings?.modeling?.base_unit
        }

        await test.step(`Open the settings modal`, async () => {
          await page.getByRole('link', { name: 'Settings' }).last().click()
          await expect(
            page.getByRole('heading', { name: 'Settings', exact: true })
          ).toBeVisible()
        })

        await test.step('Change modeling default unit within project tab', async () => {
          await expect(projectSettingsTab).toBeChecked()
          await expect(defaultUnitInput).toHaveValue('cm')
          await defaultUnitInput.selectOption('yd')
          await expect(
            page.getByText('Set default unit to "yd" for this project')
          ).toBeVisible()
          await expect(defaultUnitInput).toHaveValue('yd')
          await expect.poll(() => persistedUnit(projectSettingsPath)).toBe('yd')
        })

        await test.step('Change modeling default unit within user tab', async () => {
          await userSettingsTab.click()
          await expect(userSettingsTab).toBeChecked()
          await expect(defaultUnitInput).toHaveValue('in')
          await defaultUnitInput.selectOption('ft')
          await expect(
            page.getByText('Set default unit to "ft" as a user default')
          ).toBeVisible()
          await expect(defaultUnitInput).toHaveValue('ft')
          await expect.poll(() => persistedUnit(userSettingsPath)).toBe('ft')
        })

        // Close settings
        const settingsCloseButton = page.getByTestId('settings-close-button')
        await settingsCloseButton.click()

        await test.step('Change modeling default unit within command bar', async () => {
          const commands = page.getByRole('button', { name: 'Commands' })
          await commands.click()
          await page.getByText('Settings · modeling · default unit').click()
          await page.getByRole('option', { name: 'm', exact: true }).click()
          await expect(
            page.getByText('Set default unit to "m" for this project')
          ).toBeVisible()
          await expect.poll(() => persistedUnit(projectSettingsPath)).toBe('m')
        })

        await test.step('Change modeling default unit within gizmo', async () => {
          await page.getByTestId('units-menu').click()
          await page
            .locator('ul')
            .getByRole('button', { name: 'Inches', exact: true })
            .click()
          await expect(
            page.getByText('Updated per-file units to in.')
          ).toBeVisible()
          await expect
            .poll(() => fsp.readFile(mainFilePath, 'utf8'))
            .toContain('@settings(defaultLengthUnit = in)')
        })
      }
    )

    for (const rendererTag of ['@localRenderer', '@streamRenderer']) {
      test(
        `Changing system theme preferences (via media query) should update UI and stream ${rendererTag}`,
        { tag: ['@macos', '@windows'] },
        async ({ page, homePage, tronApp, scene: sceneFixture }) => {
          if (!tronApp) throwTronAppMissing()

          await tronApp.cleanProjectDir({
            // Override the settings so that the theme is set to `system`
            ...TEST_SETTINGS_DEFAULT_THEME,
          })

          // Selectors and constants
          const darkBackgroundCss = 'oklch(0.3012 0 264.48)'
          const lightBackgroundCss = 'oklch(0.9911 0 264.48)'
          const darkBackgroundColor: [number, number, number] = [50, 40, 51] // planes are on
          const lightBackgroundColor: [number, number, number] = [227, 222, 230] // planes are on
          const backgroundColorTolerance = 20
          const backgroundPixelIsColor = async (
            streamColor: [number, number, number],
            localColor: [number, number, number]
          ) => {
            const local = await page.evaluate(
              () => window.engineCommandManager.geometryOnly
            )
            // Probe clear canvas in local mode; the old point includes translucent
            // stream planes whose colours differ between renderers.
            return sceneFixture.getGreatestPixDiff(
              local ? { x: 1180, y: 20 } : { x: 1000, y: 200 },
              local ? localColor : streamColor
            )
          }
          const toolbar = page
            .locator('menu')
            .filter({ hasText: 'Start Sketch' })

          await test.step(`Test setup`, async () => {
            await page.emulateMedia({ colorScheme: 'light' })
            await page.setBodyDimensions({ width: 1200, height: 500 })
            await homePage.goToModelingScene()
            await sceneFixture.waitForSketchButtonEnabled()
            await page.waitForTimeout(1000)
            await expect(toolbar).toBeVisible()
          })

          await test.step(`Check the background color is light before`, async () => {
            await expect(toolbar).toHaveCSS(
              'background-color',
              lightBackgroundCss
            )
            await expect
              .poll(() =>
                backgroundPixelIsColor(lightBackgroundColor, [250, 250, 250])
              )
              .toBeLessThanOrEqual(backgroundColorTolerance)
          })

          await test.step(`Change media query preference to dark, emulating dusk with system theme`, async () => {
            await page.emulateMedia({ colorScheme: 'dark' })
          })

          await test.step(`Check the background color is dark after`, async () => {
            await expect(toolbar).toHaveCSS(
              'background-color',
              darkBackgroundCss
            )
            await expect
              .poll(() =>
                backgroundPixelIsColor(darkBackgroundColor, [30, 30, 30])
              )
              .toBeLessThanOrEqual(backgroundColorTolerance)
          })
        }
      )
    }

    test(
      `Changing system theme preferences should not override fixed light theme`,
      { tag: ['@macos', '@windows', '@streamRenderer'] },
      async ({ page, homePage, tronApp, scene: sceneFixture }) => {
        if (!tronApp) throwTronAppMissing()

        await tronApp.cleanProjectDir({
          ...TEST_SETTINGS,
          app: {
            ...TEST_SETTINGS.app,
            appearance: { theme: Themes.Light },
          },
        })

        const lightBackgroundCss = 'oklch(0.9911 0 264.48)'
        const lightBackgroundColor: [number, number, number] = [227, 222, 230]
        const streamBackgroundColorTolerance = 20
        const streamBackgroundPixelIsColor = async (
          color: [number, number, number]
        ) => {
          return sceneFixture.getGreatestPixDiff({ x: 1000, y: 200 }, color)
        }
        const toolbar = page.locator('menu').filter({ hasText: 'Start Sketch' })
        const codeMirrorContent = page
          .locator('.cm-content[data-language="kcl"]')
          .first()
        const getCodeMirrorThemeColors = async () =>
          codeMirrorContent.evaluate((element) => {
            const editor = element.closest('.cm-editor') ?? element
            const editorStyle = getComputedStyle(editor)
            const contentStyle = getComputedStyle(element)

            return {
              editorBackgroundColor: editorStyle.backgroundColor,
              contentColor: contentStyle.color,
              caretColor: contentStyle.caretColor,
            }
          })
        let codeMirrorLightThemeColors:
          | Awaited<ReturnType<typeof getCodeMirrorThemeColors>>
          | undefined

        await test.step(`Test setup`, async () => {
          await page.emulateMedia({ colorScheme: 'light' })
          await page.setBodyDimensions({ width: 1200, height: 500 })
          await homePage.goToModelingScene()
          await sceneFixture.waitForSketchButtonEnabled()
          await page.waitForTimeout(1000)
          await expect(toolbar).toBeVisible()
        })

        await test.step(`Check the fixed light theme before system change`, async () => {
          await expect(toolbar).toHaveCSS(
            'background-color',
            lightBackgroundCss
          )
          await expect(codeMirrorContent).toBeVisible()
          codeMirrorLightThemeColors = await getCodeMirrorThemeColors()
          await expect
            .poll(() => streamBackgroundPixelIsColor(lightBackgroundColor))
            .toBeLessThanOrEqual(streamBackgroundColorTolerance)
        })

        await test.step(`Change media query preference to dark, emulating dusk with fixed light theme`, async () => {
          await page.emulateMedia({ colorScheme: 'dark' })
        })

        await test.step(`Check the fixed light theme after system change`, async () => {
          await expect(toolbar).toHaveCSS(
            'background-color',
            lightBackgroundCss
          )
          if (!codeMirrorLightThemeColors) {
            throw new Error('CodeMirror light theme colors were not captured.')
          }
          await expect
            .poll(() => getCodeMirrorThemeColors())
            .toEqual(codeMirrorLightThemeColors)
          await expect
            .poll(() => streamBackgroundPixelIsColor(lightBackgroundColor))
            .toBeLessThanOrEqual(streamBackgroundColorTolerance)
        })
      }
    )

    liveEngineTest(
      'Imported model scale grid toggles on off on in live video without executing KCL',
      { tag: '@streamRenderer' },
      async ({ page, homePage, scene, cmdBar, tronApp, folderSetupFn }) => {
        test.setTimeout(90_000)
        if (!tronApp) throwTronAppMissing()
        await tronApp.cleanProjectDir({
          ...TEST_SETTINGS,
          modeling: {
            ...TEST_SETTINGS.modeling,
            show_scale_grid: true,
            // A fixed 10mm grid is completely covered by this 20mm cylinder.
            fixed_size_grid: false,
          },
        })
        const code =
          '@settings(defaultLengthUnit = mm, kclVersion = 3.0)\nimport importedBody from "body.kcl"\nbody = importedBody\n'
        await folderSetupFn(async (directory) => {
          const project = path.join(directory, 'imported-grid')
          await fsp.mkdir(project, { recursive: true })
          await fsp.writeFile(path.join(project, 'main.kcl'), code)
          await fsp.writeFile(
            path.join(project, 'body.kcl'),
            `${cacheModelCode}export importedBody = body\n`
          )
        })
        await page.setBodyDimensions({ width: 1200, height: 700 })
        await homePage.openProject('imported-grid')
        await scene.settled()
        await waitForExecutedModel(page, code)
        await scene.moveCameraTo({ x: 45, y: -60, z: 45 })
        await scene.getCameraInfo()
        await expect(page.locator('#video-stream')).toBeVisible()

        const setGrid = async (visible: boolean) => {
          await page.waitForFunction(() =>
            window.app.settings.actor.getSnapshot().matches('idle')
          )
          await cmdBar.openCmdBar()
          await cmdBar.chooseCommand('Settings · modeling · show scale grid')
          await page
            .getByRole('option', { name: visible ? 'On' : 'Off', exact: true })
            .click()
          await page.waitForFunction((visible) => {
            const editor = window.app.project?.executingEditor.value
            return (
              window.app.settings.actor.getSnapshot().matches('idle') &&
              window.app.settings.get().modeling.showScaleGrid.current ===
                visible &&
              editor &&
              !editor.isExecutingSignal.value &&
              Object.keys(editor.engineCommandManager.pendingCommands)
                .length === 0
            )
          }, visible)
          const notification = page.getByText(
            `Set show scale grid to "${visible}" as a user default.`,
            { exact: true }
          )
          await expect(notification).toBeVisible()
          await expect(notification).not.toBeVisible()
          await page.mouse.move(0, 0)
        }
        const readFrame = async () => (await presentedEngineFrame(page)).image
        const distance = (first: PNG, second: PNG, index: number) =>
          Math.abs(first.data[index] - second.data[index]) +
          Math.abs(first.data[index + 1] - second.data[index + 1]) +
          Math.abs(first.data[index + 2] - second.data[index + 2])
        await setGrid(false)
        const off = await readFrame()
        const before = await cacheSceneReceipt(page)
        expect(before.code).toBe(code)
        expect(before.bodyId).toBeTruthy()
        expect(before.engineBodyIds).toEqual([before.bodyId])
        expect(before.artifacts.length).toBeGreaterThan(0)
        await page.evaluate(() =>
          window.app.project?.executingEditor.value?.engineCommandManager.clearCommandLogs()
        )

        await setGrid(true)
        let on = off
        let changed: number[] = []
        await expect
          .poll(async () => {
            on = await readFrame()
            expect([on.width, on.height]).toEqual([off.width, off.height])
            changed = []
            for (let y = 0; y < off.height; y++)
              for (let x = 0; x < off.width; x++) {
                if (
                  x >= off.width / 3 &&
                  x < (off.width * 2) / 3 &&
                  y >= off.height / 3 &&
                  y < (off.height * 2) / 3
                )
                  continue
                const index = (y * off.width + x) * 4
                if (distance(on, off, index) >= 48) changed.push(index)
              }
            return changed.length
          })
          .toBeGreaterThanOrEqual(Math.ceil((off.width * off.height) / 1000))
        for (const visible of [false, true]) {
          await setGrid(visible)
          const expected = visible ? on : off
          await expect
            .poll(async () => {
              const frame = await readFrame()
              expect([frame.width, frame.height]).toEqual([
                off.width,
                off.height,
              ])
              return (
                changed.filter(
                  (index) => distance(frame, expected, index) <= 24
                ).length / changed.length
              )
            })
            .toBeGreaterThanOrEqual(0.9)
        }
        const after = await cacheSceneReceipt(page)
        expect(after).toMatchObject({
          code,
          bodyId: before.bodyId,
          sessionId: before.sessionId,
          engineSceneGeneration: before.engineSceneGeneration,
          executions: 0,
          isExecuting: false,
          hasErrors: false,
        })
        expect(after.artifacts).toEqual(before.artifacts)
        expect(after.engineBodyIds).toEqual(before.engineBodyIds)
      }
    )

    liveEngineTest(
      'Changing backface color setting sends updated backface command to engine',
      { tag: '@streamRenderer' },
      async ({ page, homePage, scene, editor, cmdBar }) => {
        await page.setBodyDimensions({ width: 1200, height: 500 })
        await homePage.goToModelingScene()
        await scene.settled()
        await editor.openPane()
        await editor.replaceCode('', cacheModelCode)
        await waitForExecutedModel(page, cacheModelCode)
        const before = await cacheSceneReceipt(page)
        expect(before.bodyId).toBeTruthy()
        expect(before.engineBodyIds).toEqual([before.bodyId])
        expect(before.engineSceneGeneration).toBeGreaterThan(0)
        await page.evaluate(() =>
          window.app.project?.executingEditor.value?.engineCommandManager.clearCommandLogs()
        )
        for (const color of [
          { hex: '#ff0000', rgba: { r: 1, g: 0, b: 0, a: 1 } },
          { hex: '#00ff00', rgba: { r: 0, g: 1, b: 0, a: 1 } },
          { hex: '#0000ff', rgba: { r: 0, g: 0, b: 1, a: 1 } },
        ]) {
          await test.step(`Set backface color to ${color.hex}`, async () => {
            await cmdBar.openCmdBar()
            await cmdBar.chooseCommand('Settings · modeling · backface color')
            await cmdBar.currentArgumentInput.fill(color.hex)
            await cmdBar.progressCmdBar()
            const notification = page.getByText(
              `Set backface color to "${color.hex.toUpperCase()}" as a user default`
            )
            await expect(notification).toBeVisible()
            await expect(notification).not.toBeVisible()
            await scene.settled()
            await expect
              .poll(
                () =>
                  page.evaluate(() => {
                    const logs =
                      window.app.project?.executingEditor.value
                        ?.engineCommandManager.commandLogs ?? []
                    return (
                      logs
                        .flatMap((log) =>
                          (log.type === 'send-scene' ||
                            log.type === 'send-modeling') &&
                          log.data.type === 'modeling_cmd_req' &&
                          log.data.cmd.type ===
                            'set_default_system_properties' &&
                          log.data.cmd.backface_color
                            ? [log.data.cmd.backface_color]
                            : []
                        )
                        .at(-1) ?? null
                    )
                  }),
                { timeout: 15_000 }
              )
              .toEqual(color.rgba)
            const current = await cacheSceneReceipt(page)
            expect(current).toMatchObject({
              path: before.path,
              code: before.code,
              bodyId: before.bodyId,
              sessionId: before.sessionId,
              engineSceneGeneration: before.engineSceneGeneration,
              executions: 0,
              isExecuting: false,
              hasErrors: false,
            })
            expect(current.artifacts).toEqual(before.artifacts)
            expect(current.engineBodyIds).toEqual(before.engineBodyIds)
          })
        }
      }
    )

    test(
      `Change inline units setting`,
      { tag: ['@macos', '@windows', '@localRenderer'] },
      async ({
        page,
        homePage,
        editor,
        folderSetupFn,
        debug: debugFixture,
      }) => {
        const initialInlineUnits = 'yd'
        const editedInlineUnits = { short: 'mm', long: 'Millimeters' }
        const inlineSettingsString = (s: string) =>
          `@settings(defaultLengthUnit = ${s})`
        const unitsIndicator = page.getByTestId('units-menu')
        const unitsChangeButton = (name: string) =>
          page.getByRole('button', { name, exact: true })

        await folderSetupFn(async (dir) => {
          const bracketDir = join(dir, 'project-000')
          await fsp.mkdir(bracketDir, { recursive: true })
          await fsp.copyFile(
            executorInputPath('cube.kcl'),
            join(bracketDir, 'main.kcl')
          )
        })

        await test.step(`Initial units from settings are ignored`, async () => {
          await homePage.openProject('project-000')
          await expect(unitsIndicator).toHaveText(
            'Default units for current filemm'
          )
        })

        await test.step(`Manually write inline settings`, async () => {
          await editor.openPane()
          // Clear debug logs so expectCmdLog waits for executeAst from this edit, not a prior run.
          await debugFixture.open()
          await debugFixture.clearCommandLogs()
          await debugFixture.close()
          await editor.replaceCode(
            `fn cube`,
            `${inlineSettingsString(initialInlineUnits)}
fn cube`
          )
          await debugFixture.open()
          await debugFixture.expectCommandLog(
            '[data-message-type="execution-done"]',
            20_000
          )
          await debugFixture.close()
          await expect(unitsIndicator).toContainText(initialInlineUnits)
        })

        await test.step(`Change units setting via lower-right control`, async () => {
          await unitsIndicator.click()
          await unitsChangeButton(editedInlineUnits.long).click()
          await expect(unitsIndicator).toContainText(editedInlineUnits.short)
        })
      }
    )

    test(
      `Enable and disable inline experimental features`,
      { tag: ['@macos', '@windows', '@localRenderer'] },
      async ({ page, homePage, context, editor, scene, cmdBar, toolbar }) => {
        const initialCode = `startSketchOn(XY)`
        await test.step('Settle the scene', async () => {
          await context.addInitScript((initialCode) => {
            localStorage.setItem('persistCode', initialCode)
          }, initialCode)
          await homePage.goToModelingScene()
          await scene.settled()
          await expect(toolbar.experimentalFeaturesMenu).not.toBeVisible()
        })

        await test.step('Fire command to allow experimental features', async () => {
          await cmdBar.openCmdBar()
          await cmdBar.chooseCommand('Set experimental features flag')
          await cmdBar.selectOption({ name: 'Allow' }).click()
        })

        await test.step('Check that they are enabled', async () => {
          await scene.settled()
          await editor.expectEditor.toContain(
            `@settings(experimentalFeatures = allow)
${initialCode}`,
            { shouldNormalise: true }
          )
          await expect(toolbar.experimentalFeaturesMenu).toBeVisible()
        })

        await test.step('Use the indicator to turn them off', async () => {
          await toolbar.experimentalFeaturesMenu.click()
          await page.getByRole('button', { name: 'Deny' }).click()
        })

        await test.step('Check that they are disabled', async () => {
          await scene.settled()
          await editor.expectEditor.toContain(
            `@settings(experimentalFeatures = deny)
${initialCode}`,
            { shouldNormalise: true }
          )
          await expect(toolbar.experimentalFeaturesMenu).not.toBeVisible()
        })
      }
    )
  }
)

import { homeWorkspace } from '@e2e/playwright/lib/appSetup'
import { throwTronAppMissing } from '@e2e/playwright/lib/electron-helpers'
import {
  TEST_SETTINGS,
  TEST_SETTINGS_CORRUPTED,
  TEST_SETTINGS_DEFAULT_THEME,
  TEST_SETTINGS_KEY,
} from '@e2e/playwright/storageStates'
import { selectProjectAction } from '@e2e/playwright/lib/projectSupport'
import { executorInputPath } from '@e2e/playwright/lib/testPaths'
import {
  openUserSettings,
  selectSettingsCategory,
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

test(
  'Enter adds the highlighted keybinding context or the typed text when none is active',
  { tag: '@web' },
  async ({ page, homePage }) => {
    await homePage.projectsLoaded()
    await openUserSettings(page)
    await page.getByRole('radio', { name: 'Keybindings' }).click()
    await page.getByRole('button', { name: 'Add keybinding' }).click()

    const cancel = page.getByRole('button', { name: 'Cancel new keybinding' })
    const row = page.getByRole('row').filter({ has: cancel })
    const context = row.getByPlaceholder('Add context')
    await context.fill('sket')
    await context.press('ArrowUp')
    await row
      .locator('[role="option"][data-headlessui-state~="active"]')
      .hover()
    await context.hover()
    await expect(row.getByRole('listbox')).toBeVisible()
    await expect(context).not.toHaveAttribute('aria-activedescendant')
    await context.press('Enter')
    await context.press('Tab')
    const typed = row.getByRole('button', { name: 'Remove sket condition' })
    await expect(typed).toBeVisible()
    await typed.click()

    await context.fill('mode-sketch-solv')
    await context.press('ArrowUp')
    await context.press('Enter')
    await context.press('Tab')
    await expect(
      row.getByRole('button', { name: 'Remove mode-sketch-solve condition' })
    ).toBeVisible()
    await expect(
      row.getByRole('button', { name: /^Remove .* condition$/ })
    ).toHaveCount(1)
    await cancel.click()
  }
)

test.describe(
  'Testing settings',
  {
    tag: '@desktop',
  },
  () => {
    test(
      'Stored settings are validated and fall back to defaults',
      { tag: ['@macos', '@windows'] },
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
      { tag: ['@macos', '@windows'] },
      async ({ page, homePage }) => {
        await page.setBodyDimensions({ width: 1200, height: 500 })
        await homePage.goToModelingScene()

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

        await hotkey.click()
        await page.keyboard.down('v')
        await page.keyboard.down('v')
        await page.keyboard.up('v')
        await expect(hotkey).toHaveText(['V'])
        await page.keyboard.press('v')
        await expect(hotkey).toHaveText(['V', 'V'])
        await row.getByLabel('Cancel keybinding edit').click()
      }
    )

    test('User settings can be reset', async ({
      page,
      homePage,
      scene,
      folderSetupFn,
    }) => {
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
        await selectProjectAction(page, 'Project settings')
        await expect(
          page.getByRole('heading', { name: 'Settings', exact: true })
        ).toBeVisible()
      })

      await test.step('Check settings initial values', async () => {
        await settingsSwitchTab(page)('proj')
        await selectSettingsCategory(page, 'Modeling')
        await expect(settingInput).toHaveValue(settingValues.project)

        await settingsSwitchTab(page)('user')
        await expect(settingInput).toHaveCount(0)
        await selectSettingsCategory(page, 'Modeling')
        await expect(page.getByTestId('theme')).toHaveCount(0)
        await expect(settingInput).toHaveValue(settingValues.user)
      })

      await test.step('Reset user settings', async () => {
        // Click the reset settings button.
        await selectSettingsCategory(page, 'Resets')
        await resetButton('user').click()

        await expect(async () => {
          const stored = tomlToSettings(
            await fsp.readFile(userSettingsPath, 'utf8')
          )
          expect(stored.settings).toBeDefined()
          expect(stored.settings?.modeling?.base_unit).toBeUndefined()
        }).toPass({ timeout: 5_000 })

        // Verify it is now set to the inherited default value
        await selectSettingsCategory(page, 'Modeling')
        await expect(settingInput).toHaveValue(settingValues.default)

        await test.step('Check that the project settings did not change', async () => {
          await settingsSwitchTab(page)('proj')
          await selectSettingsCategory(page, 'Modeling')
          await expect(settingInput).toHaveValue(settingValues.project)
        })
      })
    })

    test('Project settings can be reset', async ({
      page,
      homePage,
      folderSetupFn,
    }) => {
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
        await expect(page.getByTestId('app-header-project-name')).toContainText(
          'test'
        )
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
        await selectProjectAction(page, 'Project settings')
        await expect(
          page.getByRole('heading', { name: 'Settings', exact: true })
        ).toBeVisible()
      })

      await test.step('Check settings initial values', async () => {
        await settingsSwitchTab(page)('user')
        await selectSettingsCategory(page, 'Modeling')
        await expect(settingInput).toHaveValue(settingValues.user)
        // Verify we're looking at the project-level settings
        await settingsSwitchTab(page)('proj')
        await selectSettingsCategory(page, 'Modeling')
        await expect(settingInput).toHaveValue(settingValues.project)
      })

      await test.step('Reset project settings', async () => {
        // Click the reset settings button.
        await selectSettingsCategory(page, 'Resets')
        await resetButton('project').click()

        await expect(resetToast('project')).toBeVisible()
        await expect(resetToast('project')).not.toBeVisible()

        // Verify it is now set to the inherited user value
        await selectSettingsCategory(page, 'Modeling')
        await expect(settingInput).toHaveValue(settingValues.user)

        await test.step('Check that the user settings did not change', async () => {
          await settingsSwitchTab(page)('user')
          await selectSettingsCategory(page, 'Modeling')
          await expect(settingInput).toHaveValue(settingValues.user)
        })
      })
    })

    test(
      `Load desktop app with no settings file`,
      { tag: ['@macos', '@windows'] },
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
      { tag: ['@macos', '@windows'] },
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
      { tag: ['@macos', '@windows'] },
      async ({ page, toolbar, folderSetupFn, homePage, scene }) => {
        // Keep the project identity stable and avoid racing the initial project.toml write.
        const id = uuidv4()
        const settings = (showPanel: boolean) =>
          settingsToToml({
            settings: { meta: { id }, debug: { show_panel: showPanel } },
          })
        const { dir } = await folderSetupFn(async (directory) => {
          const root = join(directory, 'project-000')
          await fsp.mkdir(root, { recursive: true })
          await fsp.writeFile(join(root, 'main.kcl'), '')
          await fsp.writeFile(
            join(root, PROJECT_SETTINGS_FILE_NAME),
            settings(true)
          )
        })
        const file = join(dir, 'project-000', PROJECT_SETTINGS_FILE_NAME)
        await page.setBodyDimensions({ width: 1200, height: 500 })
        await expect(
          page.getByTestId('project-directory-settings-link')
        ).toBeVisible()
        await homePage.openProject('project-000')
        await scene.connectionEstablished()
        await expect(toolbar.debugPaneBtn).toBeAttached()

        await test.step('Hide Debug through an external project settings edit', async () => {
          await fsp.writeFile(file, settings(false))
          await expect(toolbar.debugPaneBtn).not.toBeAttached()
        })

        await test.step('Show Debug through a second external edit', async () => {
          await fsp.writeFile(file, settings(true))
          await expect(toolbar.debugPaneBtn).toBeAttached()
        })
      }
    )

    test(
      `Closing settings modal should go back to the original file being viewed`,
      { tag: ['@macos', '@windows'] },
      async (
        {
          page,
          homePage,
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
          await homePage.openProject('project-000')
          await sceneFixture.waitForSketchButtonEnabled()
          await editorFixture.openPaneAndRevealCode()
          await fileTreeFixture.openPane()
          await editorFixture.expectNormalizedCode(kclCube)

          await fileTreeFixture.selectFile('2.kcl')
          await editorFixture.expectNormalizedCode(kclCylinder)
        })

        const settingsCloseButton = page.getByTestId('settings-close-button')

        await test.step('Open and close settings', async () => {
          await selectProjectAction(page, 'Project settings')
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
      { tag: ['@macos', '@windows'] },
      async ({ page, homePage, scene }) => {
        await homePage.goToModelingScene()
        await page.evaluate(() => {
          window.engineCommandManager?.clearCommandLogs()
        })

        await test.step('Open settings, switch tabs and close', async () => {
          // In a file, this link opens settings with ?settings=project, and closing
          // drops the query again. Both used to reopen the project.
          await selectProjectAction(page, 'Project settings')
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
      { tag: ['@macos', '@windows'] },
      async ({ page, homePage }) => {
        await homePage.goToModelingScene()

        await test.step('Open project settings', async () => {
          // In a file, this link opens settings with ?settings=project
          await selectProjectAction(page, 'Project settings')
          await expect(
            page.getByRole('radio', { name: 'Project' })
          ).toBeChecked()
        })

        await test.step('Navigate Home without closing settings', async () => {
          await page.evaluate(() => history.go(-2))
          await expect(homeWorkspace(page)).toBeVisible()
          await expect(
            page.getByTestId('settings-dialog-panel')
          ).not.toBeVisible()
          await expect(page).not.toHaveURL(/\/file\//)
        })
      }
    )

    test(
      'Changing modeling default unit',
      { tag: ['@macos', '@windows'] },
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
          await selectProjectAction(page, 'Project settings')
          await expect(
            page.getByRole('heading', { name: 'Settings', exact: true })
          ).toBeVisible()
        })

        await test.step('Change modeling default unit within project tab', async () => {
          await expect(projectSettingsTab).toBeChecked()
          await selectSettingsCategory(page, 'Modeling')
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
          await selectSettingsCategory(page, 'Modeling')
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
          const form = page.getByRole('form', { name: /default unit/i })
          await form.getByLabel('Value').selectOption({ label: 'm' })
          await form.getByRole('button', { name: 'Run' }).click()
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

    test(
      'Changing system theme preferences updates the UI and scene',
      { tag: ['@macos', '@windows'] },
      async ({ page, homePage, tronApp, scene: sceneFixture }) => {
        if (!tronApp) throwTronAppMissing()

        // Electron reuses the window, so establish the media preference before startup.
        await page.emulateMedia({ colorScheme: 'light' })
        await tronApp.cleanProjectDir(TEST_SETTINGS_DEFAULT_THEME)

        // Selectors and constants
        const darkBackgroundCss = 'oklch(0.26 0 264.48)'
        const lightBackgroundCss = 'oklch(0.9551 0 264.48)'
        // Sample the clear canvas. Plane coverage varies with pane width.
        const backgroundPixelIsColor = (color: [number, number, number]) =>
          sceneFixture.getGreatestPixDiff({ x: 1180, y: 20 }, color)
        const backgroundColorTolerance = 20
        const toolbar = page.getByRole('toolbar', { name: 'Modeling tools' })

        await test.step(`Test setup`, async () => {
          await page.setBodyDimensions({ width: 1200, height: 500 })
          await homePage.goToModelingScene()
          await expect(toolbar).toBeVisible()
        })

        await test.step(`Check the background color is light before`, async () => {
          await expect(toolbar).toHaveCSS(
            'background-color',
            lightBackgroundCss
          )
          await expect
            .poll(() => backgroundPixelIsColor([250, 250, 250]))
            .toBeLessThanOrEqual(backgroundColorTolerance)
        })

        await test.step(`Change media query preference to dark, emulating dusk with system theme`, async () => {
          await page.emulateMedia({ colorScheme: 'dark' })
        })

        await test.step(`Check the background color is dark after`, async () => {
          await expect(toolbar).toHaveCSS('background-color', darkBackgroundCss)
          await expect
            .poll(() => backgroundPixelIsColor([30, 30, 30]))
            .toBeLessThanOrEqual(backgroundColorTolerance)
        })
      }
    )

    test(
      `Changing system theme preferences should not override fixed light theme`,
      { tag: ['@macos', '@windows'] },
      async ({ page, homePage, tronApp, scene }) => {
        if (!tronApp) throwTronAppMissing()

        await tronApp.cleanProjectDir({
          ...TEST_SETTINGS,
          app: {
            ...TEST_SETTINGS.app,
            appearance: { theme: Themes.Light },
          },
        })

        const lightBackgroundCss = 'oklch(0.9551 0 264.48)'
        const toolbar = page.getByRole('toolbar', { name: 'Modeling tools' })
        const backgroundPixelIsLight = () =>
          scene.getGreatestPixDiff({ x: 1180, y: 20 }, [250, 250, 250])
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
          await expect.poll(backgroundPixelIsLight).toBeLessThanOrEqual(20)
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
          await expect.poll(backgroundPixelIsLight).toBeLessThanOrEqual(20)
        })
      }
    )

    test(
      `Change inline units setting`,
      { tag: ['@macos', '@windows'] },
      async ({ page, homePage, editor, folderSetupFn }) => {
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
          await editor.replaceCodeByTyping(
            `fn cube`,
            `${inlineSettingsString(initialInlineUnits)}
fn cube`
          )
          // The initial value is mm. Seeing yd confirms this edit reached the
          // active document, whereas an execution log can belong to an earlier run.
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
      { tag: ['@macos', '@windows'] },
      async ({
        page,
        homePage,
        folderSetupFn,
        editor,
        scene,
        cmdBar,
        toolbar,
      }) => {
        const initialCode = 'answer = 42'
        await test.step('Settle the scene', async () => {
          await folderSetupFn(async (dir) => {
            const root = join(dir, 'experimental-settings')
            await fsp.mkdir(root, { recursive: true })
            await fsp.writeFile(
              join(root, 'main.kcl'),
              `@settings(kclVersion = 3.0)
${initialCode}`
            )
          })
          await homePage.openProject('experimental-settings')
          await scene.settled()
          await expect(toolbar.experimentalFeaturesMenu).not.toBeVisible()
        })

        await test.step('Fire command to allow experimental features', async () => {
          await cmdBar.openCmdBar()
          await cmdBar.chooseCommand('Set experimental features flag')
          const form = page.getByRole('form', {
            name: /experimental features flag/i,
          })
          await form.getByLabel('Level').selectOption({ label: 'allow' })
          await form.getByRole('button', { name: 'Run' }).click()
        })

        await test.step('Check that they are enabled', async () => {
          await scene.settled()
          await editor.expectEditor.toContain(
            `@settings(kclVersion = 3.0, experimentalFeatures = allow)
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
            `@settings(kclVersion = 3.0, experimentalFeatures = deny)
${initialCode}`,
            { shouldNormalise: true }
          )
          await expect(toolbar.experimentalFeaturesMenu).not.toBeVisible()
        })
      }
    )
  }
)

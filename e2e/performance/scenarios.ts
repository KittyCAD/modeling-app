import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { expect } from '@playwright/test'
import { homeWorkspace } from '@e2e/playwright/lib/appSetup'
import {
  measureProject,
  otherProject,
  projectName,
} from '@e2e/performance/navigation'
import type { Locator, Page, TestInfo } from '@playwright/test'
import type { Fixtures } from '@e2e/playwright/fixtures/fixtureSetup'
import type { ComparisonContext } from '@e2e/performance/comparison'
import { panes } from '@src/lib/interactionPerformance/outcomes'
import { interactions } from '@src/lib/interactionPerformance/definitions'
import type { InteractionDescription } from '@src/lib/interactionPerformance/types'

export type ScenarioFixtures = Pick<
  Fixtures,
  'homePage' | 'scene' | 'fs' | 'folderSetupFn'
> & { page: Page }

export async function prepareHome({
  page,
  homePage,
}: Pick<ScenarioFixtures, 'page' | 'homePage'>) {
  await homePage.waitForAuthentication()
  await page.waitForFunction(() =>
    window.app.settings.actor.getSnapshot().matches('idle')
  )
  // The dashboard and library both host the palette. Opening the directory
  // library here would change the surface whose first interaction is timed.
  await expect(homeWorkspace(page)).toBeVisible()
  expect(
    await page.evaluate(() => ({
      desktop: Boolean(window.electron),
      hasProject: window.app.project !== undefined,
      engineStarted: window.app.engineCommandManager.started,
    }))
  ).toEqual({ desktop: true, hasProject: false, engineStarted: false })
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.setBodyDimensions({ width: 1200, height: 800 })
  await page.evaluate(() => document.fonts.ready)
  await expect(
    page.getByTestId(interactions.commandPaletteOpen.testId)
  ).toBeEnabled()
  await expect(page.getByTestId('command-bar-wrapper')).toBeHidden()
}

export async function prepareModeling(
  { page, homePage, scene, fs, folderSetupFn }: ScenarioFixtures,
  testInfo?: TestInfo
) {
  await folderSetupFn(async (dir) => {
    const model = new Uint8Array(
      await readFile(
        path.join(
          'rust',
          'kcl-lib',
          'tests',
          'named_views_hide_extrude',
          'input.kcl'
        )
      )
    )
    for (const name of [projectName, otherProject]) {
      const projectDir = path.join(dir, name)
      await fs.mkdir(projectDir, { recursive: true })
      await fs.writeFile(path.join(projectDir, 'main.kcl'), model)
      await fs.writeFile(path.join(projectDir, name + '.txt'), new Uint8Array())
    }
  })
  await homePage.waitForAuthentication()
  await page.waitForFunction(() =>
    window.app.settings.actor.getSnapshot().matches('idle')
  )
  // Select the scored viewport before loading the model.
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.setBodyDimensions({ width: 1200, height: 800 })
  if (testInfo) {
    await homePage.projectsLoaded()
    const project = homePage.projectCard.filter({
      has: page.getByText(projectName, { exact: true }),
    })
    await measureProject(page, testInfo, { journey: 'open', target: project })
  } else await homePage.openProject(projectName)
  await scene.connectionEstablished()
  await scene.settled()
  await expect
    .poll(() =>
      scene.streamWrapper.evaluate((element) => {
        const runtime = element.playwrightScene?.runtime
        return (
          !!runtime &&
          !runtime.executing.value &&
          !runtime.failed.value &&
          runtime.state.value.artifactGraph.size > 0
        )
      })
    )
    .toBe(true)
  await page.evaluate(() => document.fonts.ready)
  // Preserve the initial layout, so the first cycle contains the first pane inputs.
  await expect(page.locator(panes.code.close)).toBeVisible()
  await expect(page.locator(panes.files.open)).toBeVisible()
  await expect(page.getByTestId('command-bar-wrapper')).toBeHidden()
  await expect(page.locator(`${panes.code.panel} .cm-content`)).toBeEditable()
  await expect(page.locator(panes.tree.open)).toBeVisible()
  await expect(
    page.getByRole('button', { name: /transform: open menu$/ })
  ).toHaveAttribute('aria-expanded', 'false')
  await expect(page.getByTestId(interactions.extrudeOpen.testId)).toBeEnabled()
}

interface ScenarioAction {
  definition: InteractionDescription
  control?: Locator
  verify: () => Promise<void>
}

export function scenarioActions(
  context: ComparisonContext,
  page: Page
): ScenarioAction[] {
  const palette = [
    {
      definition: interactions.commandPaletteOpen,
      verify: () => expect(page.getByTestId('cmd-bar-search')).toBeEditable(),
    },
    {
      definition: interactions.commandPaletteClose,
      verify: () =>
        expect(page.getByTestId('command-bar-wrapper')).toBeHidden(),
    },
  ]
  return context === 'home'
    ? palette
    : [
        ...palette,
        {
          definition: interactions.codePaneClose,
          control: page.locator(panes.code.close),
          verify: () => expect(page.locator(panes.code.panel)).toHaveCount(0),
        },
        {
          definition: interactions.codePaneOpen,
          control: page.locator(panes.code.open),
          verify: () =>
            expect(
              page.locator(`${panes.code.panel} .cm-content`)
            ).toBeEditable(),
        },
        {
          definition: interactions.filesPaneOpen,
          control: page.locator(panes.files.open),
          verify: () =>
            expect(
              page.getByRole('treeitem', { name: 'main.kcl', exact: true })
            ).toBeVisible(),
        },
        {
          definition: interactions.filesPaneClose,
          control: page.locator(panes.files.close),
          verify: () => expect(page.locator(panes.files.panel)).toHaveCount(0),
        },
        {
          definition: interactions.featureTreeOpen,
          control: page.locator(panes.tree.open),
          verify: async () => {
            await expect(
              page
                .locator(panes.tree.panel)
                .getByTestId('feature-tree-operation-item')
                .first()
            ).toBeVisible()
            await expect(
              page.getByTestId('operation-group-caret').first()
            ).toHaveAttribute('aria-expanded', 'false')
          },
        },
        {
          definition: interactions.sketchGroupExpand,
          control: page.getByTestId('operation-group-caret').first(),
          verify: async () => {
            const control = page.getByTestId('operation-group-caret').first()
            await expect(control).toHaveAttribute('aria-expanded', 'true')
            await expect(control).toHaveAttribute('aria-controls', /\S+/)
            const panelId = await control.getAttribute('aria-controls')
            await expect(
              page
                .locator(`[id="${panelId}"]`)
                .getByTestId('feature-tree-operation-item')
                .first()
            ).toBeVisible()
          },
        },
        {
          definition: interactions.sketchGroupCollapse,
          control: page.getByTestId('operation-group-caret').first(),
          verify: async () => {
            const control = page.getByTestId('operation-group-caret').first()
            await expect(control).toHaveAttribute('aria-expanded', 'false')
            await expect(control).not.toHaveAttribute('aria-controls')
          },
        },
        {
          definition: interactions.featureTreeClose,
          control: page.locator(panes.tree.close),
          verify: () => expect(page.locator(panes.tree.panel)).toHaveCount(0),
        },
        {
          definition: interactions.transformMenuOpen,
          control: page.getByRole('button', {
            name: /transform: open menu$/,
          }),
          verify: async () => {
            for (const tool of ['translate', 'rotate']) {
              await expect(page.getByTestId(`dropdown-${tool}`)).toBeVisible()
              await expect(page.getByTestId(`dropdown-${tool}`)).toBeEnabled()
            }
          },
        },
        {
          definition: interactions.transformMenuClose,
          control: page.getByRole('button', {
            name: /transform: open menu$/,
          }),
          verify: async () => {
            await expect(page.getByTestId('dropdown-translate')).toBeHidden()
            await expect(page.getByTestId('dropdown-rotate')).toBeHidden()
          },
        },
        {
          definition: interactions.extrudeOpen,
          verify: async () => {
            const dialog = page.getByTestId('modeling-dialog')
            if (await dialog.isVisible()) {
              await expect(dialog).toHaveAttribute('aria-label', 'Extrude')
              const selection = dialog.getByRole('button', {
                name: 'Select Profiles',
                exact: true,
              })
              await expect(selection).toBeVisible()
              await expect(selection).toBeEnabled()
              return
            }
            await expect(page.getByTestId('command-name')).toHaveText('Extrude')
            await expect(page.locator('#arg-form label')).toContainText(
              'Please select'
            )
            await expect(
              page.locator('#arg-form input[name="selection"]')
            ).toBeEnabled()
          },
        },
        {
          definition: interactions.extrudeCancel,
          control: page
            .getByTestId(interactions.extrudeCancel.testId)
            .or(
              page
                .getByTestId('modeling-dialog')
                .getByRole('button', { name: 'Cancel', exact: true })
            ),
          verify: () =>
            expect(
              page
                .getByTestId('command-bar-wrapper')
                .or(page.getByTestId('modeling-dialog'))
            ).toHaveCount(0),
        },
      ]
}

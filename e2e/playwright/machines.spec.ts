import { join } from 'path'
import type { Page } from '@playwright/test'
import fsp from 'fs/promises'

import { executorInputPath } from '@e2e/playwright/lib/testPaths'
import { expect, test } from '@e2e/playwright/zoo-test'

async function setMachineApiEnabled(page: Page, enabled: boolean) {
  await page.evaluate((enabled) => {
    const appWindow = window as typeof window & {
      app: {
        settings: {
          send: (event: unknown) => void
        }
      }
    }

    appWindow.app.settings.send({
      type: 'set.app.machineApi',
      data: {
        level: 'user',
        value: enabled,
      },
    })
  }, enabled)

  await expect
    .poll(() => page.evaluate(() => window.electron?.getMachineApiRunning()))
    .toBe(enabled)
}

test(
  'Make is disabled and explains when the Machine API server is unavailable',
  { tag: '@desktop' },
  async ({ page, scene, cmdBar, folderSetupFn }, testInfo) => {
    await folderSetupFn(async (dir) => {
      const bracketDir = join(dir, 'bracket')
      await fsp.mkdir(bracketDir, { recursive: true })
      await fsp.copyFile(
        executorInputPath('cylinder-inches.kcl'),
        join(bracketDir, 'main.kcl')
      )
    })

    await page.setBodyDimensions({ width: 1200, height: 500 })
    await setMachineApiEnabled(page, true)

    await expect(page.getByText('bracket')).toBeVisible()

    await page.getByText('bracket').click()

    await scene.settled()

    const notFoundText = 'Machine API server was not discovered'
    await expect(page.getByText(notFoundText).first()).not.toBeVisible()

    await page.getByTestId('project-sidebar-toggle').click()
    const makeButton = page.getByRole('button', { name: 'Make current part' })
    // Make sure the button is visible but disabled
    await expect(makeButton).toBeVisible()
    await expect(makeButton).toBeDisabled()

    // When you hover over the button, the tooltip should show
    // that the machine-api server is not found
    await page.getByRole('group', { name: 'Make current part' }).hover()
    await expect(page.getByText(notFoundText).first()).toBeVisible()
  }
)

test(
  'When machine-api server not found home screen & project status shows the reason',
  { tag: '@desktop' },
  async ({ page, scene, cmdBar, folderSetupFn }, testInfo) => {
    await folderSetupFn(async (dir) => {
      const bracketDir = join(dir, 'bracket')
      await fsp.mkdir(bracketDir, { recursive: true })
      await fsp.copyFile(
        executorInputPath('cylinder-inches.kcl'),
        join(bracketDir, 'main.kcl')
      )
    })

    await page.setBodyDimensions({ width: 1200, height: 500 })
    await setMachineApiEnabled(page, true)

    const notFoundText = 'Machine API server was not discovered'

    await expect(page.getByText(notFoundText)).not.toBeVisible()

    const networkMachineToggle = page.getByTestId('network-machine-toggle')
    await networkMachineToggle.hover()
    await expect(page.getByText(notFoundText)).toBeVisible()

    await expect(page.getByText('bracket')).toBeVisible()

    await page.getByText('bracket').click()

    await scene.settled()

    await expect(networkMachineToggle.getByText(notFoundText)).not.toBeVisible()

    await networkMachineToggle.hover()
    await expect(networkMachineToggle.getByText(notFoundText)).toBeVisible()
  }
)

test(
  'Machine API service turns on when the setting is enabled',
  { tag: '@desktop' },
  async ({ page }) => {
    await page.setBodyDimensions({ width: 1200, height: 500 })

    await expect
      .poll(() => page.evaluate(() => window.electron?.getMachineApiRunning()))
      .toBe(false)

    await setMachineApiEnabled(page, true)
  }
)

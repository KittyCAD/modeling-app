import { openPane, type PaneId } from '@e2e/playwright/lib/paneSupport'
import { expect, type Page } from '@playwright/test'
import type { ProjectLibrarySetting } from '@src/lib/projectLibraries'
import {
  stopSettingsWrites,
  waitForAppLoad,
} from '@e2e/playwright/lib/appSetup'

export async function navigateToAppRoute(page: Page, route: string) {
  if (process.env.TARGET === 'web') await page.goto(route)
  else {
    // Finish startup and drain settings first. The outgoing renderer can still
    // publish its own visit while settings settle, overwriting the launch URL.
    await waitForAppLoad(page)
    await stopSettingsWrites(page)
    await page.evaluate(
      (path) => history.replaceState(null, '', '#' + path),
      route
    )
    await page.reload({ waitUntil: 'domcontentloaded' })
  }
}

export async function reloadApp(page: Page) {
  if (process.env.TARGET === 'desktop') await stopSettingsWrites(page)
  await page.reload({ waitUntil: 'domcontentloaded' })
}

export async function selectProjectLibraries(
  page: Page,
  libraries: ProjectLibrarySetting[]
) {
  await waitForAppLoad(page)
  await page.waitForFunction(() =>
    window.app.settings.actor.getSnapshot().matches('idle')
  )
  await page.evaluate((libraries) => {
    window.app.settings.actor.send({
      type: 'set.app.libraries',
      data: { level: 'user', value: libraries },
    })
  }, libraries)
  await page.waitForFunction(() =>
    window.app.settings.actor.getSnapshot().matches('idle')
  )
}

export async function installPausedClock(page: Page) {
  const time = new Date()
  await page.clock.install({ time })
  await page.clock.pauseAt(new Date(time.getTime() + 1_000))
}

/** Pause an installed clock at the current browser time. */
export async function pauseAppClock(page: Page) {
  const pauseTime = await page.evaluate(() => Date.now())
  // Keep the browser clock from passing the target before `pauseAt` reaches it.
  await page.clock.setFixedTime(pauseTime)
  await page.clock.pauseAt(pauseTime)
  // Let `runFor` and `resume` advance the date along with the timers.
  await page.clock.setSystemTime(pauseTime)
}

export async function openLayoutPanes(page: Page, ...paneIds: PaneId[]) {
  for (const id of paneIds) await openPane(page, id)
}

export async function openProjectLibrary(page: Page, title: string) {
  await page
    .getByRole('link', {
      name: `Open ${title} library`,
      exact: true,
    })
    .click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(title)
}

export async function expectWorkspaceVisit(page: Page, workspace: string) {
  await expect
    .poll(() => page.evaluate(() => history.state?.workspace))
    .toBe(workspace)
  await expect(page).not.toHaveURL(/[?&]workspace=/)
}

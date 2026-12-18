import { test, expect } from '@e2e/playwright/base-test'
import { prepareStorage } from '@e2e/playwright/lib/projectStorageFixture'
import {
  openPane,
  closePane,
  paneRegion,
  type PaneId,
} from '@e2e/playwright/lib/paneSupport'
import { openKclCodePanel } from '@e2e/playwright/lib/editorSupport'
import { panes } from '@src/lib/interactionPerformance/outcomes'

test('probes workspace toggles @web', async ({ context, page }, testInfo) => {
  const storage = await prepareStorage('cloud', page, context, testInfo)
  await storage.seedAndOpen('Probe', '@settings(kclVersion = 3.0)\nvalue = 5\n')
  await expect(page.locator(panes.code.close)).toBeVisible()
  await expect(page.locator(panes.files.open)).toBeVisible()
  await expect(page.locator(panes.tree.open)).toBeVisible()
  await page.locator(panes.code.close).click()
  await expect(page.locator(panes.code.panel)).toHaveCount(0)
  await openKclCodePanel(page)
  await expect(page.locator(panes.code.panel + ' .cm-content')).toBeEditable()
  for (const id of [
    'files',
    'feature-tree',
    'named-views',
    'bodies',
    'variables',
    'logs',
  ] as PaneId[]) {
    await openPane(page, id)
    await expect(paneRegion(page, id)).toBeVisible()
    await openPane(page, id)
    await closePane(page, id)
    await expect(paneRegion(page, id)).toHaveCount(0)
  }
  await openPane(page, 'files')
  await expect(
    page.locator(panes.files.panel + ' [role=treeitem]').first()
  ).toBeVisible()
  await expect(page.locator(panes.files.close)).toBeVisible()
  expect(
    await page.evaluate(
      () =>
        JSON.parse(
          localStorage.getItem('zds.workspace.modeling')!
        ).root.children[0].children.find((a: any) => a.id === 'files').collapsed
    )
  ).toBe(false)
})

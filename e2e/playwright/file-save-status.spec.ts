import { expect, test } from '@e2e/playwright/base-test'
import { mockCloudStorage } from '@e2e/playwright/lib/cloudStorageFixture'
import { mockClientErrorReports, setup } from '@e2e/playwright/lib/appSetup'

test(
  'keeps save progress and Retry in the workspace toolbar without shifting history',
  { tag: ['@web', '@browsers'] },
  async ({ context, page }, testInfo) => {
    await mockClientErrorReports(context)
    await mockCloudStorage(context)
    await setup(context, page, testInfo)
    const projectId = '12902000-0000-4000-8000-000000000091'
    const release = Promise.withResolvers<undefined>()
    let fail = true
    try {
      await page.goto(`/project/${projectId}`)
      const editor = page.locator('.cm-content').first()
      await editor.waitFor({ state: 'visible', timeout: 60_000 })
      const header = page.getByTestId('app-header')
      const breadcrumb = page.getByTestId('project-sidebar-toggle')
      // The tab strip mounts after the editor and changes the project title position.
      await expect(
        page
          .getByRole('navigation', { name: 'Workspace tabs' })
          .getByTestId('app-header-project-name')
      ).toBeVisible()
      const toolbar = page.getByRole('region', { name: 'Workspace status' })
      await expect(
        header.getByRole('combobox', { name: 'Workspace' })
      ).toHaveValue('Design')
      await expect(
        toolbar.getByRole('button', { name: 'Publish' })
      ).toBeVisible()
      await editor.press('ControlOrMeta+End')
      await page.evaluate(async () => {
        await document.fonts.ready
      })
      const before = await breadcrumb.boundingBox()
      expect(before).not.toBeNull()
      const historyButtons = page.getByTestId('app-header-undo-redo')
      const historyBefore = await historyButtons.boundingBox()
      expect(historyBefore).not.toBeNull()
      await expect(
        toolbar.getByRole('status').filter({ hasText: /Saving|Save failed/ })
      ).toHaveCount(0)
      await context.route(`**/user/projects/${projectId}`, async (route) => {
        if (route.request().method() === 'PUT') {
          await release.promise
          if (fail) {
            await route.fulfill({
              status: 500,
              json: { message: 'Save failed' },
            })
            return
          }
        }
        await route.fallback()
      })

      await editor.press('Enter')
      await editor.pressSequentially('// edited contents')

      const status = toolbar
        .getByRole('status')
        .filter({ hasText: /Saving|Save failed/ })
      await expect(status).toHaveText('Saving…')
      await expect(
        status.getByRole('img', { name: 'Unsaved changes' })
      ).toBeVisible()
      await expect(header).not.toContainText('Saving…')
      const saving = await status.boundingBox()
      expect(saving).not.toBeNull()
      expect(saving!.x).toBeGreaterThanOrEqual(
        historyBefore!.x + historyBefore!.width
      )
      expect(await breadcrumb.boundingBox()).toEqual(before)
      expect(await historyButtons.boundingBox()).toEqual(historyBefore)
      await page.screenshot({
        path: testInfo.outputPath('save-status-saving.png'),
      })

      release.resolve(undefined)
      await expect(status).toContainText('Save failed')
      const retry = status.getByRole('button', { name: 'Retry' })
      await expect(retry).toBeVisible()
      await expect(
        status.getByRole('img', { name: 'Unsaved changes' })
      ).toBeVisible()
      await page.setViewportSize({ width: 900, height: 800 })
      await expect(retry).toBeInViewport()

      fail = false
      await retry.click()
      await expect(status).toHaveCount(0)
      await expect(editor).toContainText('// edited contents')
    } finally {
      release.resolve(undefined)
    }
  }
)

test(
  'Explains why a background project stayed open when saving failed',
  { tag: ['@web'] },
  async ({ page, context }, info) => {
    await mockClientErrorReports(context)
    const { project } = await mockCloudStorage(context)
    project.files['notes.txt'] = 'Drawing notes'
    await page.routeWebSocket('**/ws/ml/copilot**', () => {})
    await setup(context, page, info, [], { reload: false })
    await page.goto(`/project/${project.id}?workspace=modeling&file=notes.txt`)
    const code = page.locator(
      '[data-area-type="editors.code"] .cm-content:visible'
    )
    await expect(code).toContainText('Drawing notes', { timeout: 20_000 })
    let fail = true
    await page.route(`**/user/projects/${project.id}`, (route) =>
      route.request().method() === 'PUT' && fail
        ? route.fulfill({ status: 503, json: { message: 'Unavailable' } })
        : route.fallback()
    )
    await code.click()
    await page.keyboard.insertText('Clamp plate')
    const retry = page.getByRole('button', { name: 'Retry', exact: true })
    await expect(retry).toBeVisible({ timeout: 10_000 })

    const tabs = page.getByRole('navigation', { name: 'Workspace tabs' })
    await tabs.getByRole('button', { name: 'New Home tab' }).click()
    await expect(retry).toBeHidden()
    const tab = tabs.getByRole('link', { name: project.title })
    await tabs
      .getByRole('button', { name: `Close ${project.title} tab` })
      .click()
    await expect(
      page.getByText(
        `Couldn’t close “${project.title}”. If saving still fails, choose Retry in that tab.`
      )
    ).toBeVisible()
    await expect(tab).not.toHaveAttribute('aria-current', 'page')
    fail = false
    await tab.click()
    await retry.click()
    await expect
      .poll(() => project.files['notes.txt'].toString())
      .toContain('Clamp plate')
  }
)

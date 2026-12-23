import { expect, test } from '@e2e/playwright/base-test'
import { setup } from '@e2e/playwright/lib/appSetup'
import { mockCloudStorage } from '@e2e/playwright/lib/cloudStorageFixture'

test(
  'Cloud edits request a reload warning before autosave starts',
  { tag: ['@web'] },
  async ({ page, context }, info) => {
    const { project, uploads } = await mockCloudStorage(context)
    project.files['notes.txt'] = 'Drawing notes'
    await page.routeWebSocket('**/ws/ml/copilot**', () => {})
    await setup(context, page, info, [], { reload: false })
    await page.goto(`/project/${project.id}?workspace=modeling&file=notes.txt`)
    const code = page.locator(
      '[data-area-type="editors.code"] .cm-content:visible'
    )
    await expect(code).toContainText('Drawing notes', { timeout: 20_000 })

    const warns = () =>
      page.evaluate(() => {
        const event = new Event('beforeunload', { cancelable: true })
        window.dispatchEvent(event)
        return event.defaultPrevented
      })
    expect(await warns()).toBe(false)
    await code.click()
    await page.keyboard.insertText('Clamp plate')
    await expect(code).toContainText('Clamp plate')
    expect(uploads).toHaveLength(0)
    expect(await warns()).toBe(true)

    await expect
      .poll(() => project.files['notes.txt'].toString(), { timeout: 10_000 })
      .toContain('Clamp plate')
    await expect.poll(warns).toBe(false)
  }
)

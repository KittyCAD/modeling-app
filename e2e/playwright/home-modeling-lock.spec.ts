import { expect, test } from '@e2e/playwright/base-test'
import { setup } from '@e2e/playwright/lib/appSetup'
import { mockCloudStorage } from '@e2e/playwright/lib/cloudStorageFixture'

test(
  'The Home file lock and toolbar remain separate in narrow Modeling areas',
  { tag: ['@web'] },
  async ({ page, context }, info) => {
    const { project } = await mockCloudStorage(context)
    await page.routeWebSocket('**/ws/ml/copilot**', () => {})
    await setup(context, page, info, [], { reload: false })
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.goto(
      `/project/${project.id}?workspace=home.preview&file=main.kcl`
    )
    const model = page.getByRole('region', { name: 'Modeling', exact: true })
    const tool = (name: string) =>
      model.getByRole('button', { name, exact: true })
    await tool('Project Files').click()
    await expect(page.getByRole('treeitem', { name: 'main.kcl' })).toBeVisible()
    const divider = page.locator(
      '[data-layout-divider]:has(+ [data-panel-id="modeling-scene"])'
    )
    const width = () => model.evaluate((node) => node.clientWidth)
    const [x, y] = await divider.evaluate((node) => {
      const box = node.getBoundingClientRect()
      return [box.x + box.width / 2, box.y + box.height / 2]
    })
    const delta = (await width()) - 135
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + delta, y, { steps: 10 })
    await page.mouse.up()
    await expect.poll(width).toBeLessThan(148)
    await tool('Lock to this file').click()
    await expect(tool('Show toolbar')).toBeVisible()
    await tool('Unlock and follow selected file').click()
    await expect(tool('Lock to this file')).toBeVisible()
    await expect(tool('Modeling shortcuts')).toBeInViewport({ ratio: 1 })
    await expect(tool('Collapse Modeling')).toBeInViewport({ ratio: 1 })
  }
)

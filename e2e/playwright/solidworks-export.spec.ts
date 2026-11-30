import { expect, test } from '@e2e/playwright/zoo-test'
import { DefaultLayoutPaneID } from '@src/lib/layout/configs/default'
import { readFile } from 'node:fs/promises'

const part = `@settings(defaultLengthUnit = mm, kclVersion = 3.0)
profile = sketch(on = XY) {
  a = line(start = [0mm, 0mm], end = [10mm, 0mm])
  b = line(start = [10mm, 0mm], end = [10mm, 20mm])
  c = line(start = [10mm, 20mm], end = [0mm, 20mm])
  d = line(start = [0mm, 20mm], end = [0mm, 0mm])
}
part = extrude(region(segments = [profile.a, profile.b]), length = -5mm)
`
const format = 'SolidWorks (.sldprt)'
const tag = ['@web', '@browsers', '@localRenderer']

test(
  'hides SolidWorks from export formats by default',
  { tag },
  async ({ page, homePage, scene, toolbar, editor }) => {
    await homePage.createAndGoToProject('solidworks-disabled')
    await scene.waitForSketchButtonEnabled()
    await toolbar.openPane(DefaultLayoutPaneID.Code)
    await editor.replaceCode('', part)
    await expect(await toolbar.getFeatureTreeOperation('part', 0)).toBeVisible()
    await scene.settled()
    await page.getByTestId('export-pane-button').click()
    await expect(page.getByRole('option', { name: 'STEP' })).toBeVisible()
    await expect(page.getByRole('option', { name: format })).toHaveCount(0)
  }
)

test.describe('SolidWorks export enabled', () => {
  test.use({ userFeatures: ['solidworks_export'] })

  test(
    'submits the current KCL and downloads the completed export',
    { tag },
    async ({ page, homePage, scene, toolbar, editor, cmdBar }) => {
      const jobId = '1ebf7b72-034d-4533-ae41-46cb41b82f89'
      const artifact = Buffer.from(
        'SolidWorks artifact from the export endpoint'
      )
      await page.route('**/kcl/exports', async (route) => {
        await route.fulfill({
          status: 202,
          json: { id: jobId, status: 'queued' },
        })
      })
      await page.route(`**/kcl/exports/${jobId}`, async (route) => {
        await route.fulfill({ json: { id: jobId, status: 'succeeded' } })
      })
      await page.route(`**/kcl/exports/${jobId}/artifact`, async (route) => {
        if (route.request().method() === 'DELETE') {
          await route.fulfill({ status: 204 })
          return
        }
        await route.fulfill({
          contentType: 'application/octet-stream',
          body: artifact,
        })
      })

      await homePage.createAndGoToProject('solidworks-enabled')
      await scene.waitForSketchButtonEnabled()
      await toolbar.openPane(DefaultLayoutPaneID.Code)
      await editor.replaceCode('', part)
      await expect(
        await toolbar.getFeatureTreeOperation('part', 0)
      ).toBeVisible()
      await scene.settled()
      await page.getByTestId('export-pane-button').click()
      await page.getByRole('option', { name: format }).click()

      const [request, file] = await Promise.all([
        page.waitForRequest(
          (request) =>
            request.method() === 'POST' &&
            new URL(request.url()).pathname === '/kcl/exports'
        ),
        page.waitForEvent('download'),
        page.waitForRequest(
          (request) =>
            request.method() === 'DELETE' &&
            new URL(request.url()).pathname === `/kcl/exports/${jobId}/artifact`
        ),
        cmdBar.submit(),
      ])
      const submitted: unknown = request.postDataJSON()
      expect(submitted).toMatchObject({
        target: 'solidworks',
        project: { entrypoint: 'main.kcl', files: { 'main.kcl': part } },
      })
      expect(file.suggestedFilename()).toBe('solidworks-enabled.sldprt')
      expect(await readFile(await file.path())).toEqual(artifact)
    }
  )
})

import { selectProjectAction } from '@e2e/playwright/lib/projectSupport'
import fsp from 'fs/promises'

import { expect, test } from '@e2e/playwright/zoo-test'
import { encode } from '@msgpack/msgpack'
import type { Page } from '@playwright/test'
import { DefaultLayoutPaneID } from '@src/lib/layout/configs/default'
import { isRecord } from '@src/lib/utils'
import { parse as parseUuid } from 'uuid'

test.describe('Feature-gated exports', () => {
  const part = `@settings(defaultLengthUnit = mm, kclVersion = 3.0)
profile = sketch(on = XY) {
  a = line(start = [0mm, 0mm], end = [10mm, 0mm])
  b = line(start = [10mm, 0mm], end = [10mm, 20mm])
  c = line(start = [10mm, 20mm], end = [0mm, 20mm])
  d = line(start = [0mm, 20mm], end = [0mm, 0mm])
}
part = extrude(region(segments = [profile.a, profile.b]), length = -5mm)
`
  const format = 'SLDPRT'
  const tag = ['@web']
  const disabledMessage =
    "SolidWorks export isn't enabled for this account or organization. Contact Zoo Support to request access."

  async function interceptSolidWorksExport(
    page: Page,
    respond: (requestId: string, command: Record<string, unknown>) => Buffer
  ) {
    await page.routeWebSocket('**/ws/modeling/commands**', (socket) => {
      const server = socket.connectToServer()
      socket.onMessage((message) => {
        const request: unknown =
          typeof message === 'string' ? JSON.parse(message) : undefined
        if (
          isRecord(request) &&
          request.type === 'modeling_cmd_req' &&
          typeof request.cmd_id === 'string' &&
          isRecord(request.cmd) &&
          request.cmd.type === 'export3d' &&
          isRecord(request.cmd.format) &&
          request.cmd.format.type === 'sldprt'
        ) {
          socket.send(respond(request.cmd_id, request.cmd))
        } else {
          server.send(message)
        }
      })
    })
  }

  test(
    'hides SolidWorks from export formats by default',
    { tag },
    async ({ page, homePage, scene, toolbar, editor, modelingDialog }) => {
      await homePage.createAndGoToProject('solidworks-disabled')
      await scene.waitForSketchButtonEnabled()
      await toolbar.openPane(DefaultLayoutPaneID.Code)
      await editor.replaceCode('', part)
      await expect(
        await toolbar.getFeatureTreeOperation('part', 0)
      ).toBeVisible()
      await scene.settled()
      await selectProjectAction(page, 'Export 3D model')
      const formats = modelingDialog.options('Format')
      await expect(formats.locator('option', { hasText: 'STEP' })).toHaveCount(
        1
      )
      await expect(formats.locator('option', { hasText: format })).toHaveCount(
        0
      )
    }
  )

  test.describe('SolidWorks export enabled', () => {
    test.use({ userFeatures: ['solidworks_export'] })

    test(
      'exports the current KCL and its imports through the modeling socket',
      { tag },
      async ({
        page,
        homePage,
        scene,
        toolbar,
        modelingDialog,
        folderSetupFn,
        fs,
      }) => {
        const dependency = '@settings(kclVersion = 3.0)\nexport depth = -5mm\n'
        const source = part
          .replace('profile =', 'import depth from "depth.kcl"\nprofile =')
          .replace('part = extrude', 'exportedPart = extrude')
          .replace('length = -5mm', 'length = depth')
        const artifact = Buffer.from('SolidWorks part from the modeling socket')
        let submitted: unknown
        await interceptSolidWorksExport(page, (id, command) => {
          submitted = command
          return Buffer.from(
            encode({
              request_id: parseUuid(id),
              success: true,
              resp: {
                type: 'export',
                data: { files: [{ name: 'part.sldprt', contents: artifact }] },
              },
            })
          )
        })

        await folderSetupFn(async (directory) => {
          const project = await fs.join(directory, 'solidworks-enabled')
          await fs.mkdir(project, { recursive: true })
          const encoder = new TextEncoder()
          for (const [name, code] of [
            ['main.kcl', source],
            ['depth.kcl', dependency],
            ['scratch.kcl', part],
          ]) {
            await fs.writeFile(
              await fs.join(project, name),
              encoder.encode(code)
            )
          }
        })
        await homePage.openProject('solidworks-enabled')
        await scene.waitForModelReady()
        await expect(
          await toolbar.getFeatureTreeOperation('exportedPart', 0)
        ).toBeVisible()
        await selectProjectAction(page, 'Export 3D model')
        await modelingDialog.options('Format').selectOption({ label: format })

        const [file] = await Promise.all([
          page.waitForEvent('download'),
          modelingDialog.submit(),
        ])
        expect(submitted).toMatchObject({
          format: { type: 'sldprt', default_length_unit: 'mm' },
        })
        expect(submitted).toHaveProperty('kcl_source', {
          entrypoint: 'main.kcl',
          files: [
            {
              path: 'main.kcl',
              contents: Array.from(new TextEncoder().encode(source)),
            },
            {
              path: 'depth.kcl',
              contents: Array.from(new TextEncoder().encode(dependency)),
            },
          ],
        })
        expect(file.suggestedFilename()).toBe('solidworks-enabled.sldprt')
        expect(await fsp.readFile(await file.path())).toEqual(artifact)
      }
    )

    test(
      'shows the server’s support message when export access is denied',
      { tag },
      async ({ page, homePage, scene, toolbar, editor, modelingDialog }) => {
        await interceptSolidWorksExport(page, (id) =>
          Buffer.from(
            encode({
              request_id: parseUuid(id),
              success: false,
              errors: [
                { error_code: 'feature_disabled', message: disabledMessage },
              ],
            })
          )
        )
        await homePage.createAndGoToProject('solidworks-denied')
        await scene.waitForSketchButtonEnabled()
        await toolbar.openPane(DefaultLayoutPaneID.Code)
        await editor.replaceCode('', part)
        await expect(
          await toolbar.getFeatureTreeOperation('part', 0)
        ).toBeVisible()
        await scene.settled()

        await selectProjectAction(page, 'Export 3D model')
        await modelingDialog.options('Format').selectOption({ label: format })
        await modelingDialog.submit()
        await expect(
          page.getByText(disabledMessage, { exact: true })
        ).toBeVisible()
      }
    )
  })
})

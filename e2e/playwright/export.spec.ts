import path from 'path'
import fsp from 'fs/promises'

import { throwTronAppMissing } from '@e2e/playwright/lib/electron-helpers'
import { executorInputPath } from '@e2e/playwright/lib/testPaths'
import { getPlaywrightDownloadDir } from '@e2e/playwright/lib/exportSupport'
import { expect, test } from '@e2e/playwright/zoo-test'
import { encode } from '@msgpack/msgpack'
import type { Page } from '@playwright/test'
import { DefaultLayoutPaneID } from '@src/lib/layout/configs/default'
import { isRecord } from '@src/lib/utils'
import { parse as parseUuid } from 'uuid'

test(
  'export works on the first try',
  {
    tag: [
      '@desktop',
      '@macos',
      '@windows',
      '@skipLocalEngine',
      '@localRenderer',
    ],
  },
  async (
    {
      page,
      scene,
      tronApp,
      cmdBar,
      toolbar,
      folderSetupFn,
      fileTree: fileTreeFixture,
    },
    testInfo
  ) => {
    if (!tronApp) throwTronAppMissing()

    await folderSetupFn(async (dir) => {
      const bracketDir = path.join(dir, 'bracket')
      await Promise.all([fsp.mkdir(bracketDir, { recursive: true })])
      await Promise.all([
        fsp.copyFile(
          executorInputPath('cylinder-inches.kcl'),
          path.join(bracketDir, 'other.kcl')
        ),
        fsp.copyFile(
          executorInputPath('e2e-can-sketch-on-chamfer.kcl'),
          path.join(bracketDir, 'main.kcl')
        ),
      ])
    })
    await page.setBodyDimensions({ width: 1200, height: 500 })

    await test.step('on open of project', async () => {
      // Open the project
      const projectName = page.getByText(`bracket`)
      await expect(projectName).toBeVisible()
      await projectName.click()
      await scene.settled()

      // Expect zero errors in gutter
      await expect(page.locator('.cm-lint-marker-error')).not.toBeVisible()

      // Click the export button
      const exportButton = page.getByTestId('export-pane-button')
      await expect(exportButton).toBeVisible()
      await exportButton.click()

      // Select the first format option
      const gltfOption = cmdBar.selectOption({ name: 'glTF' })
      const exportFileName = `bracket.glb` // project is named `bracket`
      await expect(gltfOption).toBeVisible()
      await page.keyboard.press('Enter')

      // Click the checkbox
      await cmdBar.submit()

      // Expect it to succeed
      const errorToastMessage = page.getByText(`Error while exporting`)
      const engineErrorToastMessage = page.getByText(`Nothing to export`)
      await expect(errorToastMessage).not.toBeVisible()
      await expect(engineErrorToastMessage).not.toBeVisible()

      const successToastMessage = page.getByText(`Exported successfully`)
      // We only care if one toast popped up, but don't worry if more do.
      await expect(successToastMessage.first()).toBeVisible()

      // Check for the exported file
      const firstFileFullPath = path.resolve(
        getPlaywrightDownloadDir(tronApp.projectDirName),
        exportFileName
      )
      await test.step('Check the binary glTF export', async () => {
        await expect
          .poll(
            async () => {
              try {
                const outputGlb = await fsp.readFile(firstFileFullPath)
                return outputGlb.subarray(0, 4).toString('utf8')
              } catch (error: unknown) {
                void error
                return ''
              }
            },
            { timeout: 15_000 }
          )
          .toBe('glTF')
        const outputGlb = await fsp.readFile(firstFileFullPath)
        expect(outputGlb.byteLength).toBeGreaterThan(30_000)
        expect(outputGlb.readUInt32LE(4)).toBe(2)
        expect(outputGlb.readUInt32LE(8)).toBe(outputGlb.byteLength)
      })
    })

    await test.step('on open of file in file pane', async () => {
      await fileTreeFixture.openPane()

      // Click on the other file
      await scene.waitForExecutionDoneAfter(() =>
        fileTreeFixture.openFile('other.kcl')
      )

      // Close the file pane
      await fileTreeFixture.closePane()
      await scene.settled()

      // Expect zero errors in gutter
      await expect(page.locator('.cm-lint-marker-error')).not.toBeVisible()

      // Click the export button
      const exportButton = page.getByTestId('export-pane-button')
      await expect(exportButton).toBeEnabled()
      await exportButton.click()

      // Select the first format option
      const gltfOption = cmdBar.selectOption({ name: 'glTF' })
      const exportFileName = `other.glb` // source file is named `other.kcl`
      await expect(gltfOption).toBeVisible()
      await page.keyboard.press('Enter')

      // Click the checkbox
      await cmdBar.submit()

      // Look out for the toast message
      const exportingToastMessage = page.getByText(`Exporting...`)
      const alreadyExportingToastMessage = page.getByText(`Already exporting`)
      // A fast export can finish before the progress toast is observed.
      // The completed file below is the authoritative success condition.
      await expect(alreadyExportingToastMessage).not.toBeVisible()

      // Expect it to succeed
      const errorToastMessage = page.getByText(`Error while exporting`)
      const engineErrorToastMessage = page.getByText(`Nothing to export`)
      await expect(errorToastMessage).not.toBeVisible()
      await expect(engineErrorToastMessage).not.toBeVisible()

      // Check for the exported file.
      const secondFileFullPath = path.resolve(
        getPlaywrightDownloadDir(tronApp.projectDirName),
        exportFileName
      )
      await test.step('Check the binary glTF export', async () => {
        await expect
          .poll(
            async () => {
              try {
                const outputGlb = await fsp.readFile(secondFileFullPath)
                return outputGlb.subarray(0, 4).toString('utf8')
              } catch (error: unknown) {
                void error
                return ''
              }
            },
            { timeout: 15_000 }
          )
          .toBe('glTF')
        const outputGlb = await fsp.readFile(secondFileFullPath)
        expect(outputGlb.byteLength).toBeGreaterThan(40_000)
        expect(outputGlb.readUInt32LE(4)).toBe(2)
        expect(outputGlb.readUInt32LE(8)).toBe(outputGlb.byteLength)
      })
      await expect(exportingToastMessage).not.toBeVisible()
      await expect(alreadyExportingToastMessage).not.toBeVisible()
      await expect(errorToastMessage).not.toBeVisible()
      await expect(engineErrorToastMessage).not.toBeVisible()
    })
  }
)

test(
  'DXF export works from feature tree sketch context menu',
  {
    tag: [
      '@desktop',
      '@macos',
      '@windows',
      '@skipLocalEngine',
      '@localRenderer',
    ],
  },
  async (
    {
      page,
      scene,
      tronApp,
      cmdBar,
      toolbar,
      folderSetupFn,
      fileTree: fileTreeFixture,
      debug: debugFixture,
      editor: editorFixture,
    },
    testInfo
  ) => {
    if (!tronApp) throwTronAppMissing()

    await folderSetupFn(async (dir) => {
      const sketchDir = path.join(dir, 'sketch-project')
      await fsp.mkdir(sketchDir, { recursive: true })
      await fsp.writeFile(
        path.join(sketchDir, 'main.kcl'),
        `sketch001 = startSketchOn(XY)
profile001 = startProfile(sketch001, at = [-18.26, 13.11])
  |> line(end = [9.86, -32.02])
  |> xLine(length = 18.11)
  |> line(end = [11.44, 33.04])
  |> line(endAbsolute = [profileStartX(%), profileStartY(%)])
  |> close()
extrude001 = extrude(profile001, length = 5)`
      )
    })
    await page.setBodyDimensions({ width: 1200, height: 500 })

    // Open the project
    const projectName = page.getByText(`sketch-project`)
    await expect(projectName).toBeVisible()
    await projectName.click()
    await scene.settled()

    // Expect zero errors in gutter
    await expect(page.locator('.cm-lint-marker-error')).not.toBeVisible()

    // Close other panes and ensure only feature tree is open

    await fileTreeFixture.closePane()
    await debugFixture.close()
    await editorFixture.closePane()

    // Open the feature tree pane
    await toolbar.openFeatureTreePane()

    // Find the sketch operation in the feature tree
    const sketchNode = await toolbar.getFeatureTreeOperation('Sketch', 0)
    await expect(sketchNode).toBeVisible()

    // Right-click to open context menu
    await sketchNode.click({ button: 'right' })

    // Verify that "Export to DXF" option is present and click it
    const dxfExportOption = page.getByTestId('context-menu-export-dxf')
    await expect(dxfExportOption).toBeVisible()
    await dxfExportOption.click()

    // Expect it to succeed - check for various error types
    const errorToastMessage = page.getByText('Failed to export sketch to DXF')
    const generalErrorToastMessage = page.getByText('Error while exporting')
    const engineErrorToastMessage = page.getByText('Nothing to export')
    await expect(errorToastMessage).not.toBeVisible()
    await expect(generalErrorToastMessage).not.toBeVisible()
    await expect(engineErrorToastMessage).not.toBeVisible()

    const successToastMessage = page.getByText('DXF export completed [TEST].')
    await expect(successToastMessage.first()).toBeVisible()

    // Check for the exported DXF file
    const exportFileName = 'sketch001.dxf'
    const dxfFileFullPath = path.resolve(
      getPlaywrightDownloadDir(tronApp.projectDirName),
      exportFileName
    )

    await test.step('Check the DXF export size', async () => {
      await expect
        .poll(
          async () => {
            try {
              const outputDxf = await fsp.readFile(dxfFileFullPath)
              return outputDxf.byteLength
            } catch (error: unknown) {
              void error
              return 0
            }
          },
          { timeout: 15_000 }
        )
        .toBeGreaterThan(500) // DXF files should have meaningful content
    })
  }
)

test(
  'DXF export works for second sketch in feature tree',
  {
    tag: [
      '@desktop',
      '@macos',
      '@windows',
      '@skipLocalEngine',
      '@localRenderer',
    ],
  },
  async (
    {
      page,
      scene,
      tronApp,
      cmdBar,
      toolbar,
      folderSetupFn,
      fileTree: fileTreeFixture,
      debug: debugFixture,
      editor: editorFixture,
    },
    testInfo
  ) => {
    if (!tronApp) throwTronAppMissing()

    await folderSetupFn(async (dir) => {
      const sketchDir = path.join(dir, 'second-sketch-project')
      await fsp.mkdir(sketchDir, { recursive: true })
      await fsp.writeFile(
        path.join(sketchDir, 'main.kcl'),
        `sketch001 = startSketchOn(XY)
profile001 = startProfile(sketch001, at = [0, 0])
  |> yLine(length = 5)
  |> xLine(length = 5)
  |> yLine(length = -5)
  |> line(endAbsolute = [profileStartX(%), profileStartY(%)])
  |> close()
extrude001 = extrude(profile001, length = 2)
sketch002 = startSketchOn(extrude001, face = END)
profile002 = circle(sketch002, center = [2.5, 2.5], radius = 2)`
      )
    })
    await page.setBodyDimensions({ width: 1200, height: 500 })

    // Open the project
    const projectName = page.getByText(`second-sketch-project`)
    await expect(projectName).toBeVisible()
    await projectName.click()
    await scene.settled()

    // Expect zero errors in gutter
    await expect(page.locator('.cm-lint-marker-error')).not.toBeVisible()

    // Close other panes and ensure only feature tree is open

    await fileTreeFixture.closePane()
    await debugFixture.close()
    await editorFixture.closePane()

    // Open the feature tree pane
    await toolbar.openFeatureTreePane()

    // Find the second sketch operation in the feature tree
    const secondSketchNode = await toolbar.getFeatureTreeOperation('Sketch', 1)
    await expect(secondSketchNode).toBeVisible()

    // Right-click to open context menu
    await secondSketchNode.click({ button: 'right' })

    // Verify that "Export to DXF" option is present and click it
    const dxfExportOption = page.getByTestId('context-menu-export-dxf')
    await expect(dxfExportOption).toBeVisible()
    await dxfExportOption.click()

    const successToastMessage = page.getByText('DXF export completed [TEST].')
    await expect(successToastMessage.first()).toBeVisible()

    // Check for the exported DXF file
    const exportFileName = 'sketch002.dxf'
    const dxfFileFullPath = path.resolve(
      getPlaywrightDownloadDir(tronApp.projectDirName),
      exportFileName
    )

    await test.step('Check the DXF export size', async () => {
      await expect
        .poll(
          async () => {
            try {
              const outputDxf = await fsp.readFile(dxfFileFullPath)
              return outputDxf.byteLength
            } catch (error: unknown) {
              void error
              return 0
            }
          },
          { timeout: 15_000 }
        )
        .toBeGreaterThan(500) // DXF files should have meaningful content
    })
  }
)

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
  const format = 'SolidWorks (.sldprt)'
  const tag = ['@web', '@browsers', '@localRenderer']
  const disabledMessage =
    'SolidWorks export isn’t enabled for this account or organization. Contact Zoo Support to request access.'

  async function interceptSolidWorksExport(
    page: Page,
    respond: (
      requestId: string,
      command: Record<string, unknown>
    ) => string | Buffer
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
    async ({ page, homePage, scene, toolbar, editor }) => {
      await homePage.createAndGoToProject('solidworks-disabled')
      await scene.waitForSketchButtonEnabled()
      await toolbar.openPane(DefaultLayoutPaneID.Code)
      await editor.replaceCode('', part)
      await expect(
        await toolbar.getFeatureTreeOperation('part', 0)
      ).toBeVisible()
      await scene.settled()
      await page.getByTestId('export-pane-button').click()
      await expect(page.getByRole('option', { name: 'STEP' })).toBeVisible()
      await expect(page.getByRole('option', { name: format })).toHaveCount(0)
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
        editor,
        cmdBar,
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
            ['main.kcl', part],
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
        await scene.waitForSketchButtonEnabled()
        await toolbar.openPane(DefaultLayoutPaneID.Code)
        await editor.replaceCode('', source)
        await expect(
          await toolbar.getFeatureTreeOperation('exportedPart', 0)
        ).toBeVisible()
        await scene.settled()
        await page.getByTestId('export-pane-button').click()
        await page.getByRole('option', { name: format }).click()

        const [file] = await Promise.all([
          page.waitForEvent('download'),
          cmdBar.submit(),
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
      async ({ page, homePage, scene, toolbar, editor, cmdBar }) => {
        await interceptSolidWorksExport(page, (request_id) =>
          JSON.stringify({
            request_id,
            success: false,
            errors: [
              { error_code: 'feature_disabled', message: disabledMessage },
            ],
          })
        )
        await homePage.createAndGoToProject('solidworks-denied')
        await scene.waitForSketchButtonEnabled()
        await toolbar.openPane(DefaultLayoutPaneID.Code)
        await editor.replaceCode('', part)
        await expect(
          await toolbar.getFeatureTreeOperation('part', 0)
        ).toBeVisible()
        await scene.settled()

        await page.getByTestId('export-pane-button').click()
        await page.getByRole('option', { name: format }).click()
        await cmdBar.submit()
        await expect(
          page.getByText(disabledMessage, { exact: true })
        ).toBeVisible()
      }
    )
  })
})

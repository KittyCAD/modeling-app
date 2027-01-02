import { selectProjectAction } from '@e2e/playwright/lib/projectSupport'
import path from 'path'
import fsp from 'fs/promises'

import { throwTronAppMissing } from '@e2e/playwright/lib/electron-helpers'
import { getPlaywrightDownloadDir } from '@e2e/playwright/lib/exportSupport'
import { executorInputPath } from '@e2e/playwright/lib/testPaths'
import { expect, test } from '@e2e/playwright/zoo-test'
import type { Download } from '@playwright/test'
import { DefaultLayoutPaneID } from '@src/lib/layout/configs/default'

function expectGlbBytes(outputGlb: Buffer, minBytes: number) {
  expect(outputGlb.subarray(0, 4).toString('utf8')).toBe('glTF')
  expect(outputGlb.byteLength).toBeGreaterThan(minBytes)
  expect(outputGlb.readUInt32LE(4)).toBe(2)
  expect(outputGlb.readUInt32LE(8)).toBe(outputGlb.byteLength)
}

async function expectGlbDownload(download: Download, minBytes: number) {
  expectGlbBytes(await fsp.readFile(await download.path()), minBytes)
}

async function expectGlbFile(filePath: string, minBytes: number) {
  await expect
    .poll(
      async () => {
        try {
          return (await fsp.readFile(filePath)).subarray(0, 4).toString('utf8')
        } catch (error: unknown) {
          void error
          return ''
        }
      },
      { timeout: 15_000 }
    )
    .toBe('glTF')
  expectGlbBytes(await fsp.readFile(filePath), minBytes)
}

async function expectDxfDownload(download: Download, minBytes: number) {
  const outputDxf = await fsp.readFile(await download.path())
  expect(outputDxf.byteLength).toBeGreaterThan(minBytes)
}

test.describe('Export on desktop', { tag: '@desktop' }, () => {
  test('glTF export downloads a valid binary file', async ({
    page,
    homePage,
    scene,
    tronApp,
    modelingDialog,
    folderSetupFn,
    fs,
  }) => {
    if (!tronApp) throwTronAppMissing()

    await folderSetupFn(async (directory) => {
      const project = await fs.join(directory, 'bracket')
      await fs.mkdir(project, { recursive: true })
      await fs.writeFile(
        await fs.join(project, 'main.kcl'),
        await fsp.readFile(executorInputPath('e2e-can-sketch-on-chamfer.kcl'))
      )
    })
    await homePage.openProject('bracket')
    await scene.settled()
    await expect(page.locator('.cm-lint-marker-error')).not.toBeVisible()

    await selectProjectAction(page, 'Export 3D model')
    await expect(
      modelingDialog.options('Format').locator('option:checked')
    ).toHaveText('glTF')
    await expect(
      modelingDialog.options('Storage').locator('option:checked')
    ).toHaveText('binary')
    await modelingDialog.submit()

    await expectGlbFile(
      path.resolve(
        getPlaywrightDownloadDir(tronApp.projectDirName),
        'bracket.glb'
      ),
      30_000
    )
    await expect(page.getByText('Exported successfully').first()).toBeVisible()
  })
})

test.describe('Export', { tag: '@web' }, () => {
  test('glTF export downloads a valid binary file', async ({
    page,
    homePage,
    scene,
    modelingDialog,
    folderSetupFn,
    fs,
  }) => {
    await folderSetupFn(async (directory) => {
      const project = await fs.join(directory, 'bracket')
      await fs.mkdir(project, { recursive: true })
      await fs.writeFile(
        await fs.join(project, 'main.kcl'),
        await fsp.readFile(executorInputPath('e2e-can-sketch-on-chamfer.kcl'))
      )
    })
    await homePage.openProject('bracket')
    await scene.settled()
    await expect(page.locator('.cm-lint-marker-error')).not.toBeVisible()

    await selectProjectAction(page, 'Export 3D model')
    const format = modelingDialog.options('Format')
    const storage = modelingDialog.options('Storage')
    await expect(format.locator('option:checked')).toHaveText('glTF')
    await expect(storage.locator('option:checked')).toHaveText('binary')
    await storage.selectOption({ label: 'embedded' })
    await format.selectOption({ label: 'STL' })
    await expect(storage.locator('option:checked')).toHaveText('binary')
    await expect(modelingDialog.options('Scale')).toBeVisible()
    await format.selectOption({ label: 'STEP' })
    await expect(storage).toHaveCount(0)
    await expect(modelingDialog.options('Schema')).toBeVisible()
    await format.selectOption({ label: 'glTF' })
    await expect(storage.locator('option:checked')).toHaveText('embedded')
    await expect(modelingDialog.options('Scale')).toHaveCount(0)
    await storage.selectOption({ label: 'binary' })
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      modelingDialog.submit(),
    ])
    expect(download.suggestedFilename()).toBe('bracket.glb')
    await expectGlbDownload(download, 30_000)
    await expect(page.getByText('Exported successfully').first()).toBeVisible()
  })

  test('DXF export downloads from feature tree sketch context menu', async ({
    page,
    homePage,
    scene,
    toolbar,
    editor,
  }) => {
    await homePage.createAndGoToProject('sketch-project')
    await toolbar.openPane(DefaultLayoutPaneID.Code)
    await editor.replaceCodeByTyping(
      '',
      `sketch001 = startSketchOn(XY)
profile001 = startProfile(sketch001, at = [-18.26, 13.11])
  |> line(end = [9.86, -32.02])
  |> xLine(length = 18.11)
  |> line(end = [11.44, 33.04])
  |> line(endAbsolute = [profileStartX(%), profileStartY(%)])
  |> close()
extrude001 = extrude(profile001, length = 5)`
    )
    await scene.settled()
    await expect(page.locator('.cm-lint-marker-error')).not.toBeVisible()

    await editor.closePane()
    await toolbar.openFeatureTreePane()

    const sketchNode = await toolbar.getFeatureTreeOperation('Sketch', 0)
    await expect(sketchNode).toBeVisible()
    await sketchNode.click({ button: 'right' })

    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('context-menu-export-dxf').click(),
    ])
    expect(download.suggestedFilename()).toBe('sketch001.dxf')
    await expectDxfDownload(download, 500)
    await expect(page.getByText('Exported successfully').first()).toBeVisible()
  })

  test('DXF export downloads for second sketch in feature tree', async ({
    page,
    homePage,
    scene,
    toolbar,
    editor,
  }) => {
    await homePage.createAndGoToProject('second-sketch-project')
    await toolbar.openPane(DefaultLayoutPaneID.Code)
    await editor.replaceCodeByTyping(
      '',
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
    await scene.settled()
    await expect(page.locator('.cm-lint-marker-error')).not.toBeVisible()

    await editor.closePane()
    await toolbar.openFeatureTreePane()

    const secondSketchNode = await toolbar.getFeatureTreeOperation('Sketch', 1)
    await expect(secondSketchNode).toBeVisible()
    await secondSketchNode.click({ button: 'right' })

    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByTestId('context-menu-export-dxf').click(),
    ])
    expect(download.suggestedFilename()).toBe('sketch002.dxf')
    await expectDxfDownload(download, 500)
    await expect(page.getByText('Exported successfully').first()).toBeVisible()
  })
})

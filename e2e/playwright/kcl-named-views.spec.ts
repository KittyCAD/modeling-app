import type { SceneFixture } from '@e2e/playwright/fixtures/sceneFixture'
import { paneRegion, paneButton } from '@e2e/playwright/lib/paneSupport'
import { selectProjectAction } from '@e2e/playwright/lib/projectSupport'
import { testsInputPath } from '@e2e/playwright/lib/testPaths'
import type { Page } from '@playwright/test'
import type { PromisifiedZooDesignStudioFS } from '@src/lib/fs-zds/interface'
import { expect, test } from '@e2e/playwright/zoo-test'
import { DefaultLayoutPaneID } from '@src/lib/layout'
import { readFile } from 'node:fs/promises'
import { PNG } from 'pngjs'
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js'

/** Declared apart from `MAIN_KCL` so a test can remove exactly this view. */
const TOP_VIEW_KCL = `topDown = view::named(
  "Top",
  camera = view::oriented(view::Orientation::Top, distance = 200mm),
  baseline = view::Visibility::Show,
)`

/** A view no project file declares until a test types it in. */
const SIDE_VIEW_KCL = `
sideOn = view::named(
  "Side",
  camera = view::oriented(view::Orientation::Right),
  baseline = view::Visibility::Show,
)
`

/**
 * Two modules each declaring a view named `Front`, which is the case the
 * switcher has to render apart. `panel.kcl` declares one, this file declares the
 * other, and `Top` is unique so it stays unprefixed.
 */
const MAIN_KCL = `@settings(kclVersion = "3.0-preview")

import panelFront from "panel.kcl"

plateSketch = sketch(on = XY) {
  edge1 = line(start = [var 0mm, var 0mm], end = [var 40mm, var 0mm])
  edge2 = line(start = [var 40mm, var 0mm], end = [var 40mm, var 30mm])
  edge3 = line(start = [var 40mm, var 30mm], end = [var 0mm, var 30mm])
  edge4 = line(start = [var 0mm, var 30mm], end = [var 0mm, var 0mm])
  coincident([edge1.end, edge2.start])
  coincident([edge2.end, edge3.start])
  coincident([edge3.end, edge4.start])
  coincident([edge4.end, edge1.start])
}
plateRegion = region(point = [20mm, 15mm], sketch = plateSketch)
plate = extrude(plateRegion, length = 5mm)

localFront = view::named(
  "Front",
  camera = view::oriented(view::Orientation::Back),
  baseline = view::Visibility::Show,
)

${TOP_VIEW_KCL}

importedFront = panelFront
`

/** `MAIN_KCL` with the `Top` declaration taken out, as an edit would. */
const MAIN_KCL_WITHOUT_TOP = MAIN_KCL.replace(`${TOP_VIEW_KCL}\n\n`, '')

const PANEL_KCL = `@settings(kclVersion = "3.0-preview")

export panelFront = view::named(
  "Front",
  camera = view::oriented(view::Orientation::Front),
  baseline = view::Visibility::Show,
)
`

/**
 * A Top view with its own target and distance, which is the case the quaternion
 * route has to honour instead of re-centring on the current camera target.
 */
const TOP_TARGET_KCL = `@settings(kclVersion = "3.0-preview")

plateSketch = sketch(on = XY) {
  edge1 = line(start = [var 0mm, var 0mm], end = [var 40mm, var 0mm])
  edge2 = line(start = [var 40mm, var 0mm], end = [var 40mm, var 30mm])
  edge3 = line(start = [var 40mm, var 30mm], end = [var 0mm, var 30mm])
  edge4 = line(start = [var 0mm, var 30mm], end = [var 0mm, var 0mm])
  coincident([edge1.end, edge2.start])
  coincident([edge2.end, edge3.start])
  coincident([edge3.end, edge4.start])
  coincident([edge4.end, edge1.start])
}
plateRegion = region(point = [20mm, 15mm], sketch = plateSketch)
plate = extrude(plateRegion, length = 5mm)

topAt = view::named(
  "TopAt",
  camera = view::oriented(
    view::Orientation::Top,
    target = [10mm, 20mm, 0mm],
    distance = 100mm,
  ),
  baseline = view::Visibility::Show,
)
`

const ISOMETRIC_TARGET_KCL = `${TOP_TARGET_KCL}
isometricAt = view::named(
  "IsometricAt",
  camera = view::oriented(
    view::Orientation::Isometric,
    target = [10mm, 20mm, 0mm],
    distance = 100mm,
  ),
  baseline = view::Visibility::Show,
)
`

async function writeTopTargetProject(
  dir: string,
  fs: PromisifiedZooDesignStudioFS
) {
  const projectDir = await fs.join(dir, 'top-target')
  await fs.mkdir(projectDir, { recursive: true })
  await fs.writeFile(
    await fs.join(projectDir, 'main.kcl'),
    new TextEncoder().encode(TOP_TARGET_KCL)
  )
}

async function writeIsometricTargetProject(
  dir: string,
  fs: PromisifiedZooDesignStudioFS
) {
  const projectDir = await fs.join(dir, 'isometric-target')
  await fs.mkdir(projectDir, { recursive: true })
  await fs.writeFile(
    await fs.join(projectDir, 'main.kcl'),
    new TextEncoder().encode(ISOMETRIC_TARGET_KCL)
  )
}

async function writeProject(dir: string, fs: PromisifiedZooDesignStudioFS) {
  const projectDir = await fs.join(dir, 'named-views')
  await fs.mkdir(projectDir, { recursive: true })
  await fs.writeFile(
    await fs.join(projectDir, 'main.kcl'),
    new TextEncoder().encode(MAIN_KCL)
  )
  await fs.writeFile(
    await fs.join(projectDir, 'panel.kcl'),
    new TextEncoder().encode(PANEL_KCL)
  )
}

// Both named views use the same camera so a camera change cannot hide a solid.
const VISIBILITY_KCL = `@settings(kclVersion = 3.0, defaultLengthUnit = mm)
plateSketch = sketch(on = XY) {
  rim = circle(start = [-8mm, 0mm], center = [-18mm, 0mm])
}
plate = extrude(region(point = [-18mm, 0mm], sketch = plateSketch), length = 5mm)
  |> appearance(color = "#ff0000")
bossSketch = sketch(on = XY) {
  rim = circle(start = [26mm, 0mm], center = [18mm, 0mm])
}
boss = extrude(region(point = [18mm, 0mm], sketch = bossSketch), length = 8mm)
  |> appearance(color = "#0000ff")
hide(plateSketch)
hide(bossSketch)
hide(boss)

topCamera = view::oriented(view::Orientation::Top, target = [0mm, 0mm, 0mm], distance = 120mm)
bossOnly = view::named("Boss only", camera = topCamera, baseline = view::Visibility::Hide, except = [boss])
both = view::named("Both", camera = topCamera, baseline = view::Visibility::Hide, except = [plate, boss])
`

async function applyView(page: Page, name: string) {
  await paneRegion(page, 'named-views')
    .getByRole('button', { name: `Apply ${name}`, exact: true })
    .click()
}

async function expectFitX(
  scene: SceneFixture,
  expected: [number, number] | null
) {
  await expect
    .poll(() =>
      scene.streamWrapper.evaluate((element) => {
        const renderer = element.playwrightScene!.sceneInfra!.localRenderer!
        const bounds = renderer.getFitBounds()
        return bounds
          ? [Math.round(bounds.min.x), Math.round(bounds.max.x)]
          : null
      })
    )
    .toEqual(expected)
}

async function drawnSolids(scene: SceneFixture) {
  const { width, height, data } = PNG.sync.read(
    await scene.streamWrapper.screenshot({ scale: 'css' })
  )
  // Exclude the corner controls. Channel differences tolerate changes in lighting.
  let red = 0
  let blue = 0
  for (let y = Math.floor(height * 0.2); y < height * 0.8; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4
      const r = data[i]
      const g = data[i + 1]
      const b = data[i + 2]
      if (r > Math.max(g, b) + 50) red++
      if (b > Math.max(r, g) + 50) blue++
    }
  }
  // A solid covers substantially more pixels than an axis line.
  const minimum = width * height * 0.003
  return { plate: red > minimum, boss: blue > minimum }
}

async function expectSolidVisibility(
  scene: SceneFixture,
  expected: { plate: boolean; boss: boolean }
) {
  const caps = await scene.streamWrapper.evaluate((element) => {
    const { plate, boss } =
      element.playwrightScene!.runtime.state.value.variables
    if (
      plate?.type !== 'Solid' ||
      !plate.value.endCapId ||
      boss?.type !== 'Solid' ||
      !boss.value.endCapId
    ) {
      throw new Error('Expected both extrusions to have a top face')
    }
    return { plate: plate.value.endCapId, boss: boss.value.endCapId }
  })
  const canPick = async (id: string) =>
    (await scene.getProjectedEntities({ kind: 'bodyFace', id, visible: true }))
      .length > 0
  await expect
    .poll(async () => ({
      drawn: await drawnSolids(scene),
      pickable: {
        plate: await canPick(caps.plate),
        boss: await canPick(caps.boss),
      },
    }))
    .toEqual({ drawn: expected, pickable: expected })
}

test.use({ useTestSettings: true })

test.describe('KCL named views', { tag: '@web' }, () => {
  test.describe('local renderer visibility', () => {
    test.beforeEach(async ({ page, homePage, scene, editor, toolbar }) => {
      await page.setBodyDimensions({ width: 1200, height: 800 })
      await homePage.goToModelingScene()
      await scene.waitForExecutionDoneAfter(() =>
        editor.replaceCode('', VISIBILITY_KCL)
      )
      await scene.waitForModelReady()
      await toolbar.openPane(DefaultLayoutPaneID.NamedViews)
    })

    test('reveals a hidden solid and restores the default visibility', async ({
      page,
      scene,
    }) => {
      await expectSolidVisibility(scene, { plate: true, boss: false })

      await applyView(page, 'Boss only')
      await expectSolidVisibility(scene, { plate: false, boss: true })

      await applyView(page, 'Both')
      await expectSolidVisibility(scene, { plate: true, boss: true })

      await applyView(page, 'Default View')
      await expectSolidVisibility(scene, { plate: true, boss: false })
    })

    test(
      'canceling an active view edit leaves the same solid visible and exported',
      { tag: '@browsers' },
      async ({ page, scene, modelingDialog }) => {
        await applyView(page, 'Boss only')
        await expectSolidVisibility(scene, { plate: false, boss: true })
        const row = paneRegion(page, 'named-views')
          .getByTestId('named-view-row')
          .filter({ hasText: 'Boss only' })
        await expect(row).toHaveAttribute('data-active', 'true')
        const camera = await scene.getCameraInfo()

        await row.click({ button: 'right' })
        await page.getByRole('button', { name: 'Edit', exact: true }).click()
        await modelingDialog.cancelButton.click()
        await expect(modelingDialog.locator).not.toBeAttached()
        await expect(row).toHaveAttribute('data-active', 'false')
        await expectSolidVisibility(scene, { plate: true, boss: false })
        expect(await scene.getCameraInfo()).toEqual(camera)

        await selectProjectAction(page, 'Export 3D model')
        await modelingDialog.options('Format').selectOption({ label: 'STL' })
        const [download] = await Promise.all([
          page.waitForEvent('download'),
          modelingDialog.submit(),
        ])
        const bytes = await readFile(await download.path())
        const geometry = new STLLoader().parse(Uint8Array.from(bytes).buffer)
        geometry.computeBoundingBox()
        const bounds = geometry.boundingBox
        geometry.dispose()
        // Only the plate has negative X coordinates, regardless of export units.
        expect(bounds?.min.x).toBeLessThan(0)
        expect(bounds?.max.x).toBeLessThan(0)
      }
    )

    test('reapplies the active view when a KCL edit changes default visibility', async ({
      page,
      scene,
      editor,
    }) => {
      await applyView(page, 'Boss only')
      await expectSolidVisibility(scene, { plate: false, boss: true })

      await editor.openPane()
      await scene.waitForExecutionDoneAfter(() =>
        editor.replaceCode('', VISIBILITY_KCL.replace('hide(boss)', ''))
      )
      await scene.waitForModelReady()
      await expectSolidVisibility(scene, { plate: false, boss: true })

      await applyView(page, 'Default View')
      await expectSolidVisibility(scene, { plate: true, boss: true })
    })
  })

  test(
    'excludes hidden torus pattern seams from the camera fit',
    { tag: '@browsers' },
    async ({ page, scene, homePage, editor, toolbar }) => {
      // Run locally until Engine returns copyEdgeOwnerIndices for pattern seams.
      await page.evaluate(() => {
        window.app.settings.actor.send({
          type: 'set.modeling.executeKclOnEngine',
          data: { level: 'user', value: false },
        })
      })
      await page.waitForFunction(() => {
        const snapshot = window.app.settings.actor.getSnapshot()
        return (
          snapshot.matches('idle') &&
          snapshot.context.modeling.executeKclOnEngine.current === false
        )
      })
      const code = `@settings(kclVersion = 3.0)
profile = sketch(on = XY) {
  ring = circle(start = [var 5mm, var 32mm], center = [var 5mm, var 30mm])
}
toroid = revolve(region(segments = [profile.ring]), axis = X, angle = 360deg)
copies = patternLinear3d(toroid, instances = 3, distance = 60mm, axis = [1, 0, 0])
hide(profile)
hide(copies[2])
farOnly = view::named(
  "Far copy",
  camera = view::oriented(view::Orientation::Top),
  baseline = view::Visibility::Hide,
  except = [copies[2]],
)
`
      await homePage.goToModelingScene()
      await scene.waitForExecutionDoneAfter(() => editor.replaceCode('', code))
      await scene.waitForModelReady()
      await toolbar.openPane(DefaultLayoutPaneID.NamedViews)

      // The tori have a 2 mm profile radius and centers 60 mm apart along X.
      await expectFitX(scene, [3, 67])
      await applyView(page, 'Far copy')
      await expectFitX(scene, [123, 127])
      await applyView(page, 'Default View')
      await expectFitX(scene, [3, 67])
    }
  )

  for (const withSolid of [false, true]) {
    test(
      `fits only visible geometry for a hidden OBJ ${withSolid ? 'beside a solid' : 'on its own'}`,
      { tag: '@browsers' },
      async ({ fs, folderSetupFn, homePage, page, scene, toolbar }) => {
        const solid = `profile = sketch(on = XY) {
  rim = circle(start = [var 10mm, var 0mm], center = [var 0mm, var 0mm])
}
plate = extrude(region(segments = [profile.rim]), length = 5mm)
`
        const code = `@settings(kclVersion = 3.0, defaultLengthUnit = mm)
import "cube.obj" as cube
translate(cube, x = 400mm)
hide(cube)
${withSolid ? solid : ''}
cubeOnly = view::named(
  "Cube only",
  camera = view::oriented(view::Orientation::Top),
  baseline = view::Visibility::Hide,
  except = [cube],
)
`
        await folderSetupFn(async (dir) => {
          const project = await fs.join(dir, 'imported-mesh')
          await fs.mkdir(project, { recursive: true })
          for (const file of ['cube.obj', 'cube.mtl']) {
            await fs.writeFile(
              await fs.join(project, file),
              Uint8Array.from(await readFile(testsInputPath(file)))
            )
          }
          await fs.writeFile(
            await fs.join(project, 'main.kcl'),
            new TextEncoder().encode(code)
          )
        })
        await homePage.openProject('imported-mesh')
        await scene.settled()
        await toolbar.openPane(DefaultLayoutPaneID.NamedViews)

        const defaultBounds: [number, number] | null = withSolid
          ? [-10, 10]
          : null
        await expectFitX(scene, defaultBounds)
        await applyView(page, 'Cube only')
        await expectFitX(scene, [399, 401])
        await applyView(page, 'Default View')
        await expectFitX(scene, defaultBounds)
      }
    )
  }

  test('an edit leaves the active view marked', async ({
    fs,
    homePage,
    scene,
    toolbar,
    editor,
    page,
    folderSetupFn,
  }) => {
    await folderSetupFn((dir) => writeProject(dir, fs))
    await homePage.openProject('named-views')
    await scene.settled()
    await toolbar.openPane(DefaultLayoutPaneID.NamedViews)

    const rows = paneRegion(page, 'named-views').getByTestId('named-view-row')
    const top = rows.filter({ hasText: 'Top' })

    await top.getByRole('button', { name: 'Apply Top', exact: true }).click()
    await expect(top).toHaveAttribute('data-active', 'true')

    await editor.openPane()
    await editor.replaceCode('', MAIN_KCL + SIDE_VIEW_KCL)

    // The new row is the signal that the execution finished and the pane read
    // the graph it produced.
    await expect(rows.filter({ hasText: 'Side' })).toHaveCount(1)
    await expect(top).toHaveAttribute('data-active', 'true')
  })

  test('deleting the active view returns to Default View and says so', async ({
    fs,
    homePage,
    scene,
    toolbar,
    editor,
    page,
    folderSetupFn,
  }) => {
    await folderSetupFn((dir) => writeProject(dir, fs))
    await homePage.openProject('named-views')
    await scene.settled()
    await toolbar.openPane(DefaultLayoutPaneID.NamedViews)

    const rows = paneRegion(page, 'named-views').getByTestId('named-view-row')
    const top = rows.filter({ hasText: 'Top' })
    const defaultView = rows.filter({ hasText: 'Default View' })

    await top.getByRole('button', { name: 'Apply Top', exact: true }).click()
    await expect(top).toHaveAttribute('data-active', 'true')

    await editor.openPane()
    await editor.replaceCode('', MAIN_KCL_WITHOUT_TOP)

    await expect(top).toHaveCount(0)
    await expect(defaultView).toHaveAttribute('data-active', 'true')
    await expect(
      page.getByText('The view "Top" is no longer in this program.')
    ).toBeVisible()
  })

  test('a Top view centres on its own target, not the current one', async ({
    fs,
    homePage,
    scene,
    toolbar,
    page,
    folderSetupFn,
  }) => {
    await folderSetupFn((dir) => writeTopTargetProject(dir, fs))
    await homePage.openProject('top-target')
    await scene.settled()
    const pane = paneRegion(page, 'named-views')
    await expect(paneButton(page, 'named-views')).toBeVisible()
    await expect(pane).toHaveCount(0)
    await toolbar.openPane(DefaultLayoutPaneID.NamedViews)
    await expect(pane).toBeVisible()

    const rows = pane.getByTestId('named-view-row')
    const defaultView = rows.filter({ hasText: 'Default View' })
    const top = rows.filter({ hasText: 'TopAt' })
    await expect(pane.getByTestId('named-view-create')).toBeVisible()
    await expect(defaultView).toHaveAttribute('data-active', 'true')

    await top.getByRole('button', { name: 'Apply TopAt', exact: true }).click()
    await expect(top).toHaveAttribute('data-active', 'true')
    await expect(defaultView).toHaveAttribute('data-active', 'false')

    await expect
      .poll(async () => (await scene.getCameraInfo()).position)
      .toEqual([10, 20, 100])

    await defaultView
      .getByRole('button', { name: 'Apply Default View', exact: true })
      .click()
    await expect(defaultView).toHaveAttribute('data-active', 'true')
    await expect(top).toHaveAttribute('data-active', 'false')

    await toolbar.closePane(DefaultLayoutPaneID.NamedViews)
    await expect(pane).toHaveCount(0)
  })

  test('an Isometric view uses its own target and distance', async ({
    fs,
    homePage,
    scene,
    toolbar,
    page,
    folderSetupFn,
  }) => {
    await folderSetupFn((dir) => writeIsometricTargetProject(dir, fs))
    await homePage.openProject('isometric-target')
    await scene.settled()
    await toolbar.openPane(DefaultLayoutPaneID.NamedViews)

    await paneRegion(page, 'named-views')
      .getByRole('button', { name: 'Apply IsometricAt', exact: true })
      .click()

    await expect(async () => {
      const camera = await scene.getCameraInfo()

      expect(camera.target).toEqual([10, 20, 0])
      const distance = Math.hypot(
        camera.position[0] - camera.target[0],
        camera.position[1] - camera.target[1],
        camera.position[2] - camera.target[2]
      )
      // The debug camera properties round each coordinate to two decimal places.
      expect(Math.abs(distance - 100)).toBeLessThanOrEqual(0.01)
    }).toPass({ timeout: 5_000 })
  })
})

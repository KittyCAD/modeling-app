import { holdEditorWrites } from '@e2e/playwright/lib/editorTestUtils'
import type { SceneFixture } from '@e2e/playwright/fixtures/sceneFixture'
import { resetView } from '@e2e/playwright/lib/sceneSupport'
import { expect, test } from '@e2e/playwright/zoo-test'
import type { Page, Request } from '@playwright/test'
import { isArray } from '@src/lib/utils'

/**
 * Extract a specific line from code string (1-based line number).
 * Trims whitespace from the line.
 */
function getCodeLine({ code, line }: { code: string; line: number }): string {
  const lines = code.split('\n')
  if (line < 0 || line > lines.length) {
    throw new Error(`Line ${line} is out of range (1-${lines.length})`)
  }
  return lines[line].trim()
}

/**
 * Wait for the editor code to change from the previous code.
 * Returns the new code content after it has changed.
 */
async function waitForCodeChange(
  page: Page,
  previousCode: string
): Promise<string> {
  await expect(page.locator('.cm-content')).not.toHaveText(previousCode, {
    useInnerText: true,
  })
  return await page.locator('.cm-content').innerText()
}

/**
 * Normalize code by collapsing whitespace for stable equality checks.
 */
function normaliseCode(code: string): string {
  return code.replaceAll(/\s+/g, ' ').trim()
}

/**
 * Get the midpoint coordinates between two segment IDs.
 * Returns an object with x and y coordinates.
 */
async function getMidpointBetweenSegments(
  scene: SceneFixture,
  id1: string,
  id2: string
): Promise<{ x: number; y: number }> {
  const box1 = await scene.getBoundingBoxOrThrow(`[data-segment_id="${id1}"]`)
  const box2 = await scene.getBoundingBoxOrThrow(`[data-segment_id="${id2}"]`)

  const center1X = box1.x + box1.width / 2
  const center1Y = box1.y + box1.height / 2
  const center2X = box2.x + box2.width / 2
  const center2Y = box2.y + box2.height / 2

  return {
    x: (center1X + center2X) / 2,
    y: (center1Y + center2Y) / 2,
  }
}

/**
 * Click a segment by using its DOM element's position
 * The CSS2DObjects have been made invisible but they are kept for these tests.
 * Clicking on the DOM element directly was flaky.
 */
async function clickSegmentById(
  page: Page,
  scene: SceneFixture,
  segmentId: string
) {
  const box = await scene.getBoundingBoxOrThrow(
    `[data-segment_id="${segmentId}"]`
  )
  await page.mouse.click(box.x, box.y) // box size is 1x1 px so we can ignore width, height
}

async function selectSketchSolveConstraintFromDropdown(
  page: Page,
  constraintId:
    | 'coincident'
    | 'Tangent'
    | 'Parallel'
    | 'Perpendicular'
    | 'equalLength'
    | 'vertical'
    | 'Horizontal'
    | 'Fixed'
) {
  await page.getByRole('button', { name: 'constraints: open menu' }).click()
  await expect(page.getByTestId(`dropdown-${constraintId}`)).toBeVisible()
  await page.getByTestId(`dropdown-${constraintId}`).click()
}

async function expectNoUnsupportedSelectionToast(page: Page) {
  await expect(
    page.getByText('Some faces and edges are not currently selectable.')
  ).not.toBeVisible()
}

async function dragBetweenRatios(
  page: Page,
  scene: SceneFixture,
  from: [number, number],
  to: [number, number],
  steps = 20
) {
  const fromPoint = await scene.convertPagePositionToStream(
    from[0],
    from[1],
    'ratio'
  )
  const toPoint = await scene.convertPagePositionToStream(to[0], to[1], 'ratio')

  await page.mouse.move(fromPoint.x, fromPoint.y)
  await page.mouse.down()
  await page.mouse.move(toPoint.x, toPoint.y, { steps })
  await page.mouse.up()
}

const TEST_CODE = `mySketch = startSketchOn(XZ)
myProfile = startProfile(mySketch, at = [0, 1])
  |> line(end = [-2.5, 3.75])
newSketch = sketch(on = XZ) {
  line(start = [var -0.88mm, var 0.54mm], end = [var 0.63mm, var 1.18mm])
  line(start = [var 0.85mm, var -0.57mm], end = [var -0.21mm, var 1.55mm])
  line(start = [var -1.59mm, var -0.49mm], end = [var 0.09mm, var -0.56mm])
  point(at = [var -1.44mm, var 1.16mm])
  point(at = [var -0.41mm, var 0.26mm])
  point(at = [var -0.36mm, var -1.23mm])
}
`

function withDefaultLengthUnitInches(code: string): string {
  return `@settings(defaultLengthUnit = in)

${code}`
}

test.use({ useTestSettings: true })

test.describe('Sketch solve edit tests', { tag: '@web' }, () => {
  test(
    'previews sketch drags locally and executes only on release',
    {
      tag: '@localRenderer',
    },
    async ({ page, homePage, scene, editor, toolbar }) => {
      await page.setBodyDimensions({ width: 1200, height: 720 })
      await homePage.goToModelingScene()
      await scene.settled()
      const source = `@settings(kclVersion = 3.0, defaultLengthUnit = mm, experimentalFeatures = allow)
dragSketch = sketch(on = XY) {
  p = point(at = [-18mm, var 1.2cm])
  edge = line(start = [var -14mm, var -6mm], end = [var -5mm, var -6mm])
  horizontal(edge)
  curve = arc(start = [var -3mm, var 5mm], end = [var -8mm, var 0mm], center = [var -8mm, var 5mm], direction = CW)
  ring = circle(start = [var 13mm, var 5mm], center = [var 8mm, var 5mm])
  spline = controlPointSpline(points = [[var 12mm, var -7mm], [var 18mm, var -12mm], [var 23mm, var -7mm]])
}`
      await scene.waitForExecutionDoneAfter(() =>
        editor.replaceCode('', source)
      )
      await resetView(scene)
      await toolbar.openFeatureTreePane()
      await (await toolbar.getFeatureTreeOperation('dragSketch', 0)).dblclick()
      await expect(toolbar.exitSketchBtn).toBeEnabled()
      const handles = page.locator('[data-handle="sketch-point-handle"]')
      await expect(handles).toHaveCount(11)

      // Mock sketch evaluation can run without sending an Engine command.
      // Count local interpreter entry points rather than WebSocket traffic.
      const instrumentSketchDrag = () =>
        page.getByTestId('stream').evaluate((element) => {
          const model =
            element.playwrightModeling?.behavior.presentation.value
              ?.playwrightModel
          if (!model) throw new Error('No active sketch model')
          const rust = model.rustContext
          const instrumented = Symbol.for('test-sketch-drag-instrumented')
          if (Reflect.get(rust, instrumented)) return
          Reflect.set(rust, instrumented, true)
          const preview = rust.previewSketchDrag.bind(rust)
          rust.previewSketchDrag = async (...args) => {
            performance.mark('test-sketch-drag-preview-called')
            const result = await preview(...args)
            if (result) performance.mark('test-sketch-drag-preview')
            return result
          }
          const edit = rust.editSegments.bind(rust)
          rust.editSegments = async (...args) => {
            performance.mark('test-sketch-drag-execution')
            const result = await edit(...args)
            performance.mark('test-sketch-drag-commit-finished')
            return result
          }
          const execute = rust.sketchExecuteMock.bind(rust)
          rust.sketchExecuteMock = (...args) => {
            performance.mark('test-sketch-drag-execution')
            return execute(...args)
          }
        })
      const markCount = (name: string) =>
        page.evaluate((mark) => performance.getEntriesByName(mark).length, name)
      const handle = async (index: number) => {
        const box = await handles.nth(index).boundingBox()
        if (
          !box ||
          box.width <= 0 ||
          box.height <= 0 ||
          !Object.values(box).every(Number.isFinite)
        ) {
          throw new Error('The sketch handle is not visible')
        }
        return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
      }
      const positions = () =>
        handles.evaluateAll((elements) =>
          elements.map((element) => {
            const { x, y } = element.getBoundingClientRect()
            return { x, y }
          })
        )
      const checkpoint = () =>
        page.getByTestId('stream').evaluate((element) => {
          const model =
            element.playwrightModeling?.behavior.presentation.value
              ?.playwrightModel
          if (!model) throw new Error('No active sketch model')
          return model.currentSketchCheckpointId
        })
      const midpoint = (
        a: Awaited<ReturnType<typeof handle>>,
        b: Awaited<ReturnType<typeof handle>>
      ) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })
      const drag = async (x: number, y: number, dx: number, dy: number) => {
        await instrumentSketchDrag()
        const previousCode = await editor.getCurrentCode()
        const executionMark = 'test-sketch-drag-execution'
        const previewMark = 'test-sketch-drag-preview'
        const previewCallMark = 'test-sketch-drag-preview-called'
        const previousCheckpoint = await checkpoint()
        const executionsBefore = await markCount(executionMark)
        const previewsBefore = await markCount(previewMark)
        const previewCallsBefore = await markCount(previewCallMark)
        await page.mouse.move(x, y)
        await page.mouse.down()
        await page.keyboard.down('Shift')
        let previewPositions: Awaited<ReturnType<typeof positions>> = []
        try {
          await page.mouse.move(x + dx, y + dy, { steps: 12 })
          await expect
            .poll(() => markCount(previewCallMark))
            .toBeGreaterThan(previewCallsBefore)
          await expect
            .poll(() => markCount(previewMark))
            .toBeGreaterThan(previewsBefore)
          await expect(page.locator('.cm-content')).not.toHaveText(
            previousCode,
            { useInnerText: true }
          )
          expect(await markCount(executionMark)).toBe(executionsBefore)
          previewPositions = await positions()
        } finally {
          await page.mouse.up()
          await page.keyboard.up('Shift')
        }
        await expect
          .poll(() => markCount('test-sketch-drag-commit-finished'))
          .toBe(executionsBefore + 1)
        expect(await markCount(executionMark)).toBe(executionsBefore + 1)
        await expect.poll(checkpoint).not.toBe(previousCheckpoint)
        const committedPositions = await positions()
        expect(committedPositions).toHaveLength(previewPositions.length)
        for (const [index, previewPosition] of previewPositions.entries()) {
          const committed = committedPositions[index]
          expect(
            Math.hypot(
              committed.x - previewPosition.x,
              committed.y - previewPosition.y
            )
          ).toBeLessThan(1)
        }
      }

      const point = await handle(0)
      await drag(point.x, point.y, 23, -11)
      expect((await handle(0)).x).toBeCloseTo(point.x)
      await editor.expectEditor.toContain('point(at = [-18mm, var')

      // A direct edit and its history checkpoint must restore preview inputs
      // without requiring the user to leave and re-enter the sketch.
      const previousCheckpoint = await checkpoint()
      const marker = '  marker = point(at = [var 18mm, var 17mm])'
      await editor.replaceCodeByTyping('\n}', '\n' + marker + '\n}')
      await editor.expectEditor.toContain(marker)
      await expect.poll(checkpoint).not.toBe(previousCheckpoint)
      await expect(handles).toHaveCount(12)
      const pointAfterTyping = await handle(0)
      await drag(pointAfterTyping.x, pointAfterTyping.y, 20, -11)
      const checkpointAfterDrag = await checkpoint()
      await page.locator('.cm-content').focus()
      await page.keyboard.press('ControlOrMeta+z')
      await expect.poll(checkpoint).not.toBe(checkpointAfterDrag)
      await editor.expectEditor.toContain(marker)
      let pointAfterUndo: typeof point | undefined
      await expect(async () => {
        expect(await handles.count()).toBe(12)
        pointAfterUndo = await handle(0)
      }).toPass({ timeout: 5_000 })
      if (!pointAfterUndo) {
        throw new Error('Missing sketch handle after Undo')
      }
      await drag(pointAfterUndo.x, pointAfterUndo.y, 20, -11)

      // Moving into snap range should preview the endpoint before the
      // constraint is added. A rejected snap should still commit that pose.
      const axisY = (await handle(4)).y
      const snapToAxis = async (index: number, constraint: string) => {
        const pointBeforeSnap = await handle(index)
        const snapCheckpoint = await checkpoint()
        await page.mouse.move(pointBeforeSnap.x, pointBeforeSnap.y)
        await page.mouse.down()
        let previewPosition = pointBeforeSnap
        try {
          await page.mouse.move(pointBeforeSnap.x, axisY + 3, { steps: 12 })
          await expect
            .poll(async () => Math.abs((await handle(index)).y - axisY))
            .toBeLessThan(1)
          expect(await editor.getCurrentCode()).not.toContain(constraint)
          previewPosition = await handle(index)
        } finally {
          await page.mouse.up()
        }
        await expect.poll(checkpoint).not.toBe(snapCheckpoint)
        expect(Math.abs((await handle(index)).y - axisY)).toBeLessThan(1)
        expect(
          Math.abs((await handle(index)).x - previewPosition.x)
        ).toBeLessThan(1)
      }
      await snapToAxis(11, 'horizontal([marker, ORIGIN])')
      await editor.expectEditor.toContain('horizontal([marker, ORIGIN])')
      // KCL's horizontal constraint rejects a fixed X and variable Y.
      await snapToAxis(0, 'horizontal([p, ORIGIN])')
      expect(await editor.getCurrentCode()).not.toContain(
        'horizontal([p, ORIGIN])'
      )
      await editor.expectEditor.toContain('p = point(at = [-18mm, var')

      // The next gesture uses solver inputs captured at the previous release.
      for (const dy of [24, -16]) {
        const line = midpoint(await handle(1), await handle(2))
        await drag(line.x, line.y, 0, dy)
      }
      const arcStart = await handle(3)
      const arcEnd = await handle(4)
      const arcCenter = await handle(5)
      await drag(
        arcCenter.x + (arcStart.x + arcEnd.x - 2 * arcCenter.x) / Math.SQRT2,
        arcCenter.y + (arcStart.y + arcEnd.y - 2 * arcCenter.y) / Math.SQRT2,
        19,
        -18
      )
      const circleStart = await handle(6)
      const circleCenter = await handle(7)
      await drag(
        2 * circleCenter.x - circleStart.x,
        2 * circleCenter.y - circleStart.y,
        18,
        20
      )
      const spline = midpoint(
        midpoint(await handle(8), await handle(9)),
        midpoint(await handle(9), await handle(10))
      )
      await drag(spline.x, spline.y, 18, 21)
    }
  )

  test("can edit an existing sketch and edit it's segments", async ({
    page,
    homePage,
    scene,
    cmdBar,
    editor,
    toolbar,
  }) => {
    await test.step('Set up the app with test code', async () => {
      await page.setBodyDimensions({ width: 1200, height: 500 })

      await homePage.goToModelingScene()
      await scene.waitForExecutionDoneAfter(() =>
        editor.replaceCode('', TEST_CODE)
      )

      await editor.expectEditor.toContain('sketch(on = XZ)')
    })

    await test.step('Place cursor in sketch block and verify Edit Sketch button', async () => {
      const startWidth = await page
        .getByRole('button', { name: 'Start Sketch' })
        .evaluate((button) => getComputedStyle(button).width)
      await editor.scrollToText('line(start = [var -0.88mm, var 0.54mm]')
      await page.getByText('line(start = [var -0.88mm, var 0.54mm]').click()

      await expect(
        page.getByRole('button', { name: 'Edit Sketch' })
      ).toBeVisible()
      await expect(toolbar.startSketchBtn).toHaveCSS('width', startWidth)
    })

    await test.step('Open feature tree and enter sketch edit mode', async () => {
      await toolbar.openFeatureTreePane()
      await expect(page.getByText('Building feature tree')).not.toBeVisible({
        timeout: 10000,
      })

      const solveSketchOperation = await toolbar.getFeatureTreeOperation(
        'newSketch',
        0
      )
      await solveSketchOperation.dblclick()

      await page.waitForTimeout(600)
      await expect(toolbar.exitSketchBtn).toBeEnabled()
    })

    await test.step('Verify point handles are visible', async () => {
      const pointHandles = page.locator('[data-handle="sketch-point-handle"]')
      await expect(pointHandles).toHaveCount(9)
    })

    await test.step('Drag point segment 13 down', async () => {
      const segmentBox = await scene.getBoundingBoxOrThrow(
        '[data-segment_id="14"]'
      )

      const centerX = segmentBox.x + segmentBox.width / 2
      const centerY = segmentBox.y + segmentBox.height / 2

      const lineToEdit = getCodeLine({ code: TEST_CODE, line: 9 })
      await editor.expectEditor.toContain(lineToEdit)

      await page.mouse.move(centerX, centerY)
      await page.mouse.down()
      await page.mouse.move(centerX, centerY + 50, { steps: 5 })
      await page.mouse.up()

      await page.waitForTimeout(500)

      await editor.expectEditor.not.toContain(lineToEdit)
    })

    await test.step('Drag line segment by dragging midpoint between points 8 and 9 down', async () => {
      const midpoint = await getMidpointBetweenSegments(scene, '9', '10')

      const lineToEdit = getCodeLine({ code: TEST_CODE, line: 6 })
      await editor.expectEditor.toContain(lineToEdit)

      await page.mouse.move(midpoint.x, midpoint.y)
      await page.mouse.down()
      await page.mouse.move(midpoint.x, midpoint.y + 50, { steps: 5 })
      await page.mouse.up()

      await page.waitForTimeout(500)

      await editor.expectEditor.not.toContain(lineToEdit)
    })
  })

  test(
    'add new sketch, add segments and verify a constraint can be added',
    { tag: '@web' },
    async ({ page, homePage, scene, cmdBar, editor, toolbar }) => {
      const pointHandles = page.locator('[data-handle="sketch-point-handle"]')

      await test.step('Set up the app with initial code and enable sketch solve mode', async () => {
        await page.setBodyDimensions({ width: 1200, height: 500 })

        await homePage.goToModelingScene()
      })

      await test.step('Start a new sketch and select a plane', async () => {
        await toolbar.startSketchOnDefaultPlane('Top plane')
      })

      await test.step('Add three line segments', async () => {
        await toolbar.lineBtn.click()
        await page.waitForTimeout(200) // Brief wait for tool to be active

        let previousCode = await editor.getCurrentCode()

        const cancelLineChaining = async () => {
          await page.waitForTimeout(60)
          return page.keyboard.press('Escape')
        }
        // First line segment
        const [line1Start] = scene.makeMouseHelpers(0.3, 0.4, {
          format: 'ratio',
        })
        const [line1End] = scene.makeMouseHelpers(0.3, 0.8, {
          format: 'ratio',
        })
        await line1Start()
        previousCode = await waitForCodeChange(page, previousCode)
        await line1End()
        previousCode = await waitForCodeChange(page, previousCode)
        await cancelLineChaining()
        await expect(pointHandles).toHaveCount(2)

        // Second line segment
        // Keep this start point away from the Y axis so origin/axis snapping
        // does not inject an extra horizontalDistance constraint.
        const [line2Start] = scene.makeMouseHelpers(0.6, 0.4, {
          format: 'ratio',
        })
        const [line2End] = scene.makeMouseHelpers(0.8, 0.3, {
          format: 'ratio',
        })
        await line2Start()
        previousCode = await waitForCodeChange(page, previousCode)
        await line2End()
        previousCode = await waitForCodeChange(page, previousCode)
        await cancelLineChaining()
        await expect(pointHandles).toHaveCount(4)

        // Third line segment
        const [line3Start] = scene.makeMouseHelpers(0.7, 0.4, {
          format: 'ratio',
        })
        const [line3End] = scene.makeMouseHelpers(0.15, 0.3, {
          format: 'ratio',
        })
        await line3Start()
        previousCode = await waitForCodeChange(page, previousCode)
        await line3End()
        await waitForCodeChange(page, previousCode)
        await cancelLineChaining()
        await expect(pointHandles).toHaveCount(6)
      })

      await test.step('Add three points', async () => {
        await page.getByTestId('point').click()

        let previousCode = await editor.getCurrentCode()

        // First point
        const [point1Click] = scene.makeMouseHelpers(0.2, 0.6, {
          format: 'ratio',
        })
        await point1Click()
        previousCode = await waitForCodeChange(page, previousCode)

        // Second point
        const [point2Click] = scene.makeMouseHelpers(0.5, 0.6, {
          format: 'ratio',
        })
        await point2Click()
        previousCode = await waitForCodeChange(page, previousCode)

        // Third point
        const [point3Click] = scene.makeMouseHelpers(0.6, 0.6, {
          format: 'ratio',
        })
        await point3Click()
        await waitForCodeChange(page, previousCode)
        await page.getByTestId('point').click()
      })

      await test.step('Select segments 2 and 9, then apply coincident constraint', async () => {
        await clickSegmentById(page, scene, '2')
        // await page.waitForTimeout(100)
        await clickSegmentById(page, scene, '9')
        // await page.waitForTimeout(100)

        // Click the coincident tool
        await selectSketchSolveConstraintFromDropdown(page, 'coincident')

        await editor.expectEditor.toContain(
          'coincident([line1.start, line2.end])'
        )
        await page.waitForTimeout(100)
      })
      const [clearSelection] = scene.makeMouseHelpers(0.9, 0.5, {
        format: 'ratio',
      })
      await test.step('Select lines between segments 2-3 and 5-6, then apply parallel constraint', async () => {
        await clearSelection()
        const segmentBox = await scene.getBoundingBoxOrThrow(
          '[data-segment_id="2"]'
        )
        const centerX = segmentBox.x + segmentBox.width / 2
        const centerY = segmentBox.y + segmentBox.height / 2
        await page.mouse.move(centerX, centerY)
        await page.mouse.down()
        await page.mouse.move(centerX + 200, centerY + 0, { steps: 5 })
        await page.mouse.up()
      })

      await test.step('Select lines between segments 2-3 and 5-6, then apply parallel constraint', async () => {
        // Click in dead space to clear selections
        const midpoint1_2 = await getMidpointBetweenSegments(scene, '2', '3')
        const midpoint4_5 = await getMidpointBetweenSegments(scene, '5', '6')

        await clearSelection()
        // await page.waitForTimeout(100)
        await page.mouse.click(midpoint1_2.x, midpoint1_2.y)
        // await page.waitForTimeout(100)
        await page.mouse.click(midpoint4_5.x, midpoint4_5.y)
        // await page.waitForTimeout(100)

        // Click the parallel tool
        // await page.waitForTimeout(100)
        await selectSketchSolveConstraintFromDropdown(page, 'Parallel')

        await editor.expectEditor.toContain('parallel([line1, line3])')
      })

      await test.step('Create a circle in sketch solve mode and verify code updates', async () => {
        await toolbar.circleBtn.click()
        await expect(toolbar.circleBtn).toHaveAttribute('aria-pressed', 'true')

        let previousCode = await editor.getCurrentCode()
        const [circleCenterClick] = scene.makeMouseHelpers(0.75, 0.65, {
          format: 'ratio',
        })
        const [circleRadiusClick] = scene.makeMouseHelpers(0.85, 0.78, {
          format: 'ratio',
        })

        await circleCenterClick()
        previousCode = await waitForCodeChange(page, previousCode)
        await circleRadiusClick()
        await waitForCodeChange(page, previousCode)

        await editor.expectEditor.toContain('circle(start = [')
        await expect(pointHandles).toHaveCount(11)
      })
    }
  )

  test(
    'sketch solve tool hotkeys equip tools and update the sketch',
    { tag: '@web' },
    async ({ page, homePage, scene, editor, toolbar }) => {
      await test.step('Set up the app and enter sketch solve mode', async () => {
        await page.setBodyDimensions({ width: 1200, height: 500 })
        await homePage.goToModelingScene()

        await toolbar.startSketchOnDefaultPlane('Top plane')
      })

      await test.step('Equip the line tool with its keybinding and draw a line', async () => {
        await page.keyboard.press('l')
        await expect(toolbar.lineBtn).toHaveAttribute('aria-pressed', 'true')

        let previousCode = await editor.getCurrentCode()
        const [lineStart] = scene.makeMouseHelpers(0.35, 0.45, {
          format: 'ratio',
        })
        const [lineEnd] = scene.makeMouseHelpers(0.55, 0.45, {
          format: 'ratio',
        })

        await lineStart()
        previousCode = await waitForCodeChange(page, previousCode)
        await lineEnd()
        await waitForCodeChange(page, previousCode)

        await editor.expectEditor.toContain('line(start = [')
      })

      await test.step('Equip the circle tool with its keybinding and draw a circle', async () => {
        await page.keyboard.press('c')
        await expect(toolbar.circleBtn).toHaveAttribute('aria-pressed', 'true')
        await expect(toolbar.lineBtn).toHaveAttribute('aria-pressed', 'false')

        let previousCode = await editor.getCurrentCode()
        const [circleCenter] = scene.makeMouseHelpers(0.7, 0.55, {
          format: 'ratio',
        })
        const [circleRadius] = scene.makeMouseHelpers(0.78, 0.62, {
          format: 'ratio',
        })

        await circleCenter()
        previousCode = await waitForCodeChange(page, previousCode)
        await circleRadius()
        await waitForCodeChange(page, previousCode)

        await editor.expectEditor.toContain('circle(start = [')
      })

      await test.step('Equip the center arc tool with its keybinding and draw an arc', async () => {
        await page.keyboard.press('a')
        await expect(page.getByTestId('center-arc')).toHaveAttribute(
          'aria-pressed',
          'true'
        )

        let previousCode = await editor.getCurrentCode()
        const [arcCenter] = scene.makeMouseHelpers(0.25, 0.7, {
          format: 'ratio',
        })
        const [arcStart] = scene.makeMouseHelpers(0.35, 0.7, {
          format: 'ratio',
        })
        const [arcEnd] = scene.makeMouseHelpers(0.31, 0.62, {
          format: 'ratio',
        })

        await arcCenter()
        await arcStart()
        previousCode = await waitForCodeChange(page, previousCode)
        await arcEnd()
        await waitForCodeChange(page, previousCode)

        await editor.expectEditor.toContain('arc(start = [')
      })

      await test.step('Pick hovered tools with P and unequip over empty space', async () => {
        const [, moveToLine] = scene.makeMouseHelpers(0.45, 0.45, {
          format: 'ratio',
        })
        const [, moveToCircle] = scene.makeMouseHelpers(0.78, 0.62, {
          format: 'ratio',
        })
        const [, moveToArc] = scene.makeMouseHelpers(0.35, 0.7, {
          format: 'ratio',
        })
        const [, moveToEmptySpace] = scene.makeMouseHelpers(0.1, 0.85, {
          format: 'ratio',
        })
        const getPlanePointerKey = () =>
          page.getByTestId('stream').evaluate((element) => {
            const point =
              element.playwrightScene!.sceneInfra!.getPlaneIntersectPoint()
            return point?.twoD ? `${point.twoD.x}:${point.twoD.y}` : null
          })
        const moveAndWaitForScenePointer = async (
          move: () => Promise<unknown>
        ) => {
          const previousPointer = await getPlanePointerKey()
          await move()
          await expect.poll(getPlanePointerKey).not.toBe(previousPointer)
        }

        await moveAndWaitForScenePointer(moveToEmptySpace)
        await page.keyboard.press('p')
        await expect(page.getByTestId('center-arc')).toHaveAttribute(
          'aria-pressed',
          'false'
        )

        await moveAndWaitForScenePointer(moveToLine)
        await page.keyboard.press('p')
        await expect(toolbar.lineBtn).toHaveAttribute('aria-pressed', 'true')

        await moveAndWaitForScenePointer(moveToEmptySpace)
        await page.keyboard.press('p')
        await expect(toolbar.lineBtn).toHaveAttribute('aria-pressed', 'false')

        await moveAndWaitForScenePointer(moveToCircle)
        await page.keyboard.press('p')
        await expect(toolbar.circleBtn).toHaveAttribute('aria-pressed', 'true')

        await moveAndWaitForScenePointer(moveToEmptySpace)
        await page.keyboard.press('p')
        await expect(toolbar.circleBtn).toHaveAttribute('aria-pressed', 'false')

        await moveAndWaitForScenePointer(moveToArc)
        await page.keyboard.press('p')
        await expect(page.getByTestId('center-arc')).toHaveAttribute(
          'aria-pressed',
          'true'
        )

        await moveAndWaitForScenePointer(moveToEmptySpace)
        await page.keyboard.press('p')
        await expect(page.getByTestId('center-arc')).toHaveAttribute(
          'aria-pressed',
          'false'
        )
      })
    }
  )

  test(
    'horizontal and vertical hotkeys constrain the draft line while drawing',
    { tag: '@web' },
    async ({ page, homePage, scene, editor, toolbar }) => {
      await test.step('Set up the app and enter sketch solve mode', async () => {
        await page.setBodyDimensions({ width: 1200, height: 500 })
        await homePage.goToModelingScene()

        await toolbar.startSketchOnDefaultPlane('Top plane')
      })

      const [lineStart] = scene.makeMouseHelpers(0.35, 0.45, {
        format: 'ratio',
      })
      const [line1EndClick, moveToLine1End] = scene.makeMouseHelpers(
        0.55,
        0.6,
        {
          format: 'ratio',
        }
      )
      const [line2EndClick, moveToLine2End] = scene.makeMouseHelpers(
        0.75,
        0.4,
        {
          format: 'ratio',
        }
      )

      await test.step('Draw a draft line and constrain it vertically with the hotkey', async () => {
        await page.keyboard.press('l')
        await expect(toolbar.lineBtn).toHaveAttribute('aria-pressed', 'true')

        let previousCode = await editor.getCurrentCode()
        await lineStart()
        previousCode = await waitForCodeChange(page, previousCode)
        await moveToLine1End()
        previousCode = await waitForCodeChange(page, previousCode)

        await page.keyboard.press('v')
        await editor.expectEditor.toContain('vertical(line1)')

        // The line tool must stay equipped so drawing can continue
        await expect(toolbar.lineBtn).toHaveAttribute('aria-pressed', 'true')

        previousCode = await editor.getCurrentCode()
        await line1EndClick()
        await waitForCodeChange(page, previousCode)
        await editor.expectEditor.toContain('vertical(line1)')
      })

      await test.step('Constrain the chained draft line horizontally with the hotkey', async () => {
        let previousCode = await editor.getCurrentCode()
        await moveToLine2End()
        previousCode = await waitForCodeChange(page, previousCode)

        await page.keyboard.press('h')
        await editor.expectEditor.toContain('horizontal(line2)')
        await expect(toolbar.lineBtn).toHaveAttribute('aria-pressed', 'true')

        previousCode = await editor.getCurrentCode()
        await line2EndClick()
        await waitForCodeChange(page, previousCode)
      })

      await test.step('Finish drawing and assert both constraints remain', async () => {
        await page.keyboard.press('Escape')
        await page.keyboard.press('Escape')
        await expect(toolbar.lineBtn).toHaveAttribute('aria-pressed', 'false')

        await editor.expectEditor.toContain('vertical(line1)')
        await editor.expectEditor.toContain('horizontal(line2)')
      })
    }
  )

  test(
    'unequipping line tool should not drop committed segments from the scene',
    { tag: '@web' },
    async ({ page, homePage, scene, cmdBar, editor, toolbar }) => {
      const pointHandles = page.locator('[data-handle="sketch-point-handle"]')
      const getLineCount = (code: string) =>
        (code.match(/line\(/g) ?? []).length

      await test.step('Set up the app with initial code and enable sketch solve mode', async () => {
        await page.setBodyDimensions({ width: 1200, height: 500 })
        await homePage.goToModelingScene()
      })

      await test.step('Start a new sketch and equip line tool', async () => {
        await toolbar.startSketchOnDefaultPlane('Top plane')

        await toolbar.lineBtn.click()
        await expect(toolbar.lineBtn).toHaveAttribute('aria-pressed', 'true')
      })

      await test.step('Draw first line and assert code plus scene', async () => {
        let previousCode = await editor.getCurrentCode()
        const [line1Start] = scene.makeMouseHelpers(0.3, 0.4, {
          format: 'ratio',
        })
        // Keep the endpoint above the Local Renderer notification at 1200 × 500.
        const [line1End] = scene.makeMouseHelpers(0.3, 0.65, {
          format: 'ratio',
        })

        await line1Start()
        previousCode = await waitForCodeChange(page, previousCode)
        await line1End()
        const codeAfterLine1 = await waitForCodeChange(page, previousCode)

        expect(getLineCount(codeAfterLine1)).toBe(1)
        await expect(pointHandles).toHaveCount(2)
      })

      await test.step('Click once to add second line and assert committed code plus scene', async () => {
        let previousCode = await editor.getCurrentCode()
        const [line2Click, moveToDraftLineEnd] = scene.makeMouseHelpers(
          0.8,
          0.3,
          {
            format: 'ratio',
          }
        )
        const [, moveDraftLine] = scene.makeMouseHelpers(0.7, 0.55, {
          format: 'ratio',
        })

        await moveToDraftLineEnd()
        await line2Click()
        const codeAfterLine2 = await waitForCodeChange(page, previousCode)

        expect(getLineCount(codeAfterLine2)).toBe(2)
        await expect(pointHandles).toHaveCount(4)

        await moveDraftLine()
        await expect
          .poll(async () => getLineCount(await editor.getCurrentCode()))
          .toBe(3)
        await expect(pointHandles).toHaveCount(6)
      })

      await test.step('Unequip line tool and assert committed code plus scene remain', async () => {
        await toolbar.lineBtn.click()
        await expect(toolbar.lineBtn).toHaveAttribute('aria-pressed', 'false')

        const codeAfterUnequip = await editor.getCurrentCode()
        expect(getLineCount(codeAfterUnequip)).toBe(2)
        await expect(pointHandles).toHaveCount(4)
      })
    }
  )

  test('undo still works after mixing point-click edits with direct kcl edits in sketch solve mode', async ({
    page,
    homePage,
    scene,
    cmdBar,
    editor,
    toolbar,
  }) => {
    const INITIAL_CODE = `sketch001 = sketch(on = XY) {
  line1 = line(start = [var -11.38mm, var 3.66mm], end = [var -11.5mm, var 0.43mm])
}
`
    const pointHandles = page.locator('[data-handle="sketch-point-handle"]')
    const getLineCount = (code: string) => (code.match(/line\(/g) ?? []).length
    const pressUndo = async () => {
      await page.keyboard.press('ControlOrMeta+z')
    }
    const pressRedo = async () => {
      await page.keyboard.press('ControlOrMeta+Shift+z')
    }

    const addCommittedLine = async (
      start: [number, number],
      end: [number, number],
      options: { shouldUnequip?: boolean } = {}
    ) => {
      const shouldUnequip = options.shouldUnequip ?? true
      await toolbar.lineBtn.click()
      await expect(toolbar.lineBtn).toHaveAttribute('aria-pressed', 'true')

      let previousCode = await editor.getCurrentCode()
      const [lineStart] = scene.makeMouseHelpers(start[0], start[1], {
        format: 'ratio',
      })
      const [lineEnd] = scene.makeMouseHelpers(end[0], end[1], {
        format: 'ratio',
      })

      await lineStart()
      previousCode = await waitForCodeChange(page, previousCode)
      await lineEnd()
      const committedCode = await waitForCodeChange(page, previousCode)

      if (shouldUnequip) {
        await toolbar.lineBtn.click()
        await expect(toolbar.lineBtn).toHaveAttribute('aria-pressed', 'false')
      }

      return committedCode
    }

    await test.step('Set up the app with initial sketch code and enable sketch solve mode', async () => {
      await page.setBodyDimensions({ width: 1200, height: 600 })
      await homePage.goToModelingScene()
      await scene.waitForExecutionDoneAfter(() =>
        editor.replaceCode('', INITIAL_CODE)
      )
      await editor.expectEditor.toContain('sketch001 = sketch(on = XY) {')
    })

    await test.step('Enter sketch edit mode', async () => {
      await toolbar.openFeatureTreePane()
      await expect(page.getByText('Building feature tree')).not.toBeVisible({
        timeout: 10000,
      })
      const sketchOperation = await toolbar.getFeatureTreeOperation(
        'sketch001',
        0
      )
      await sketchOperation.dblclick()
      await page.waitForTimeout(600)
      await expect(toolbar.exitSketchBtn).toBeEnabled()
      await expect(pointHandles).toHaveCount(2)
    })

    const initialCode = await editor.getCurrentCode()

    await test.step('Add a second line, unequip, and verify committed state', async () => {
      const codeWithCommittedLine2 = await addCommittedLine(
        [0.72, 0.32],
        [0.82, 0.46],
        { shouldUnequip: true }
      )

      expect(getLineCount(codeWithCommittedLine2)).toBe(2)
      await expect(pointHandles).toHaveCount(4)

      const codeAfterUnequip = await editor.getCurrentCode()
      expect(getLineCount(codeAfterUnequip)).toBe(2)
      await expect(pointHandles).toHaveCount(4)
    })

    const codeBeforeFirstPointClickEdit = await editor.getCurrentCode()

    await test.step('Add a third line and assert code plus scene', async () => {
      const codeAfterFirstPointClickEdit = await addCommittedLine(
        [0.63, 0.24],
        [0.69, 0.63],
        { shouldUnequip: true }
      )

      expect(normaliseCode(codeAfterFirstPointClickEdit)).not.toBe(
        normaliseCode(codeBeforeFirstPointClickEdit)
      )
      expect(getLineCount(codeAfterFirstPointClickEdit)).toBe(3)
      await expect(pointHandles).toHaveCount(6)
    })

    const codeAfterFirstPointClickEdit = await editor.getCurrentCode()

    await test.step('Directly remove line2 in the editor and wait for execution', async () => {
      const lineToRemove = codeAfterFirstPointClickEdit
        .split('\n')
        .find(
          (line) =>
            line.includes('line(') &&
            !line.includes('line1 = line(') &&
            line.trim() !== '}'
        )
      expect(lineToRemove).toBeDefined()
      if (!lineToRemove) {
        throw new Error('Expected added line to exist before direct edit')
      }

      await editor.replaceCodeByTyping(`${lineToRemove}\n`, '')
      await expect(pointHandles).toHaveCount(4)

      const codeAfterDirectEdit = await editor.getCurrentCode()
      expect(getLineCount(codeAfterDirectEdit)).toBe(2)
      expect(normaliseCode(codeAfterDirectEdit)).not.toBe(
        normaliseCode(codeAfterFirstPointClickEdit)
      )
      await expect(pointHandles).toHaveCount(4)
    })

    const codeAfterDirectEdit = await editor.getCurrentCode()

    await test.step('Make one more point-click edit and assert code plus scene', async () => {
      const codeAfterSecondPointClickEdit = await addCommittedLine(
        [0.33, 0.64],
        [0.4, 0.28],
        { shouldUnequip: false }
      )

      expect(normaliseCode(codeAfterSecondPointClickEdit)).not.toBe(
        normaliseCode(codeAfterDirectEdit)
      )
      expect(getLineCount(codeAfterSecondPointClickEdit)).toBe(3)
      await expect(pointHandles).toHaveCount(6)
    })

    const codeAfterSecondPointClickEdit = await editor.getCurrentCode()

    await test.step('Undo the last point-click edit, the direct edit, and the first point-click edit', async () => {
      await pressUndo()
      const codeAfterUndo1 = await waitForCodeChange(
        page,
        codeAfterSecondPointClickEdit
      )
      expect(normaliseCode(codeAfterUndo1)).toBe(
        normaliseCode(codeAfterDirectEdit)
      )
      expect(getLineCount(codeAfterUndo1)).toBe(2)
      await expect(pointHandles).toHaveCount(4)

      await pressUndo()
      const codeAfterUndo2 = await waitForCodeChange(page, codeAfterUndo1)
      expect(normaliseCode(codeAfterUndo2)).toBe(
        normaliseCode(codeAfterFirstPointClickEdit)
      )
      expect(getLineCount(codeAfterUndo2)).toBe(3)
      await expect(pointHandles).toHaveCount(6)

      await pressUndo()
      const codeAfterUndo3 = await waitForCodeChange(page, codeAfterUndo2)
      expect(normaliseCode(codeAfterUndo3)).toBe(
        normaliseCode(codeBeforeFirstPointClickEdit)
      )
      expect(normaliseCode(codeAfterUndo3)).not.toBe(normaliseCode(initialCode))
      expect(getLineCount(codeAfterUndo3)).toBe(2)
      await expect(pointHandles).toHaveCount(4)

      await pressRedo()
      const codeAfterRedo1 = await waitForCodeChange(page, codeAfterUndo3)
      expect(normaliseCode(codeAfterRedo1)).toBe(
        normaliseCode(codeAfterFirstPointClickEdit)
      )
      expect(getLineCount(codeAfterRedo1)).toBe(3)
      await expect(pointHandles).toHaveCount(6)

      await pressRedo()
      const codeAfterRedo2 = await waitForCodeChange(page, codeAfterRedo1)
      expect(normaliseCode(codeAfterRedo2)).toBe(
        normaliseCode(codeAfterDirectEdit)
      )
      expect(getLineCount(codeAfterRedo2)).toBe(2)
      await expect(pointHandles).toHaveCount(4)

      await pressRedo()
      const codeAfterRedo3 = await waitForCodeChange(page, codeAfterRedo2)
      expect(normaliseCode(codeAfterRedo3)).toBe(
        normaliseCode(codeAfterSecondPointClickEdit)
      )
      expect(getLineCount(codeAfterRedo3)).toBe(3)
      await expect
        .poll(async () => [6, 8].includes(await pointHandles.count()))
        .toBe(true)
    })
  })

  test('treats fresh direct editor sketch executions as derived source updates', async ({
    page,
    homePage,
    scene,
    cmdBar,
    editor,
    toolbar,
  }) => {
    const INITIAL_CODE = `sketch001 = sketch(on = XY) {
  line1 = line(start = [var 0mm, var 0mm], end = [var 10mm, var 0mm])
}
`
    const addedLine =
      '  line2 = line(start = [var 10mm, var 0mm], end = [var 10mm, var 5mm])'
    const isDirectEditorOutcome = (
      event: unknown
    ): event is {
      sourceText: string
      updateEditor: unknown
      writeToDisk: unknown
      addToHistory: unknown
    } =>
      typeof event === 'object' &&
      event !== null &&
      'sourceText' in event &&
      typeof event.sourceText === 'string'
    const getDirectEditorOutcomeForLine = async (line: string) => {
      const events = await page.evaluate(() =>
        Reflect.get(window, 'directEditorOutcomesForTest')
      )
      if (!isArray(events)) return null
      return events
        .filter(isDirectEditorOutcome)
        .find((event) => event.sourceText.includes(line))
    }
    const getUpdateCodeEditorCalls = async () => {
      const calls = await page.evaluate(() =>
        Reflect.get(window, 'updateCodeEditorCallsForTest')
      )
      if (!isArray(calls)) return []
      return calls.filter((call): call is string => typeof call === 'string')
    }

    await test.step('Set up a sketch and enter sketch edit mode', async () => {
      await page.setBodyDimensions({ width: 1200, height: 600 })
      await homePage.goToModelingScene()
      await scene.waitForExecutionDoneAfter(() =>
        editor.replaceCode('', INITIAL_CODE)
      )
      await editor.expectEditor.toContain('sketch001 = sketch(on = XY) {')

      await toolbar.openFeatureTreePane()
      await expect(page.getByText('Building feature tree')).not.toBeVisible({
        timeout: 10000,
      })
      const sketchOperation = await toolbar.getFeatureTreeOperation(
        'sketch001',
        0
      )
      await sketchOperation.dblclick()
      await page.waitForTimeout(600)
      await expect(toolbar.exitSketchBtn).toBeEnabled()
    })

    await test.step('Observe the fresh direct-editor execution result', async () => {
      await page.evaluate(() => {
        const directEditorOutcomes: Array<{
          sourceText: string
          updateEditor: unknown
          writeToDisk: unknown
          addToHistory: unknown
        }> = []
        const updateCodeEditorCalls: string[] = []
        const kclManager = document.querySelector('[data-testid="stream"]')
          ?.playwrightModeling?.behavior.presentation.value?.playwrightModel
        if (!kclManager) throw new Error('No active sketch model')

        const originalSendModelingEvent =
          kclManager.sendModelingEvent.bind(kclManager)
        kclManager.sendModelingEvent = ((
          ...args: Parameters<typeof kclManager.sendModelingEvent>
        ) => {
          const [event] = args
          if (event.type === 'update sketch outcome') {
            directEditorOutcomes.push({
              sourceText: event.data.sourceDelta.text,
              updateEditor: event.data.updateEditor,
              writeToDisk: event.data.writeToDisk,
              addToHistory: event.data.addToHistory,
            })
          }

          return originalSendModelingEvent(...args)
        }) satisfies typeof kclManager.sendModelingEvent

        const originalUpdateCodeEditor =
          kclManager.updateCodeEditor.bind(kclManager)
        kclManager.updateCodeEditor = ((
          ...args: Parameters<typeof kclManager.updateCodeEditor>
        ) => {
          const [code] = args
          updateCodeEditorCalls.push(code)
          return originalUpdateCodeEditor(...args)
        }) satisfies typeof kclManager.updateCodeEditor

        Reflect.set(window, 'directEditorOutcomesForTest', directEditorOutcomes)
        Reflect.set(
          window,
          'updateCodeEditorCallsForTest',
          updateCodeEditorCalls
        )
      })
    })

    await test.step('Type KCL and let its current execution finish', async () => {
      await editor.replaceCodeByTyping('\n}', `\n${addedLine}\n}`)
      await editor.expectEditor.toContain(addedLine)

      await expect
        .poll(async () => getDirectEditorOutcomeForLine(addedLine))
        .toEqual({
          sourceText: expect.stringContaining(addedLine),
          updateEditor: false,
          writeToDisk: false,
          addToHistory: false,
        })

      const updateCodeEditorCalls = await getUpdateCodeEditorCalls()
      expect(
        updateCodeEditorCalls.some((code) => code.includes(addedLine))
      ).toBe(false)
      await editor.expectEditor.toContain(addedLine)
    })
  })

  test('keeps newer copied sketch block edits when stale execution finishes', async ({
    page,
    homePage,
    scene,
    cmdBar,
    editor,
    toolbar,
  }) => {
    const INITIAL_CODE = `sketch001 = sketch(on = XY) {
  line1 = line(start = [var 0mm, var 0mm], end = [var 10mm, var 0mm])
}
`
    const copiedLine =
      '  line2 = line(start = [var 10mm, var 0mm], end = [var 10mm, var 5mm])'
    const editedLine =
      '  line2 = line(start = [var 10mm, var 0mm], end = [var 10mm, var 8mm])'
    await test.step('Set up a sketch and enter sketch edit mode', async () => {
      await page.setBodyDimensions({ width: 1200, height: 600 })
      await homePage.goToModelingScene()
      await scene.waitForExecutionDoneAfter(() =>
        editor.replaceCode('', INITIAL_CODE)
      )
      await editor.expectEditor.toContain('sketch001 = sketch(on = XY) {')

      await toolbar.openFeatureTreePane()
      await expect(page.getByText('Building feature tree')).not.toBeVisible({
        timeout: 10000,
      })
      const sketchOperation = await toolbar.getFeatureTreeOperation(
        'sketch001',
        0
      )
      await sketchOperation.dblclick()
      await page.waitForTimeout(600)
      await expect(toolbar.exitSketchBtn).toBeEnabled()
    })

    const path = await page.getByTestId('stream').evaluate((element) => {
      const model =
        element.playwrightModeling?.behavior.presentation.value?.playwrightModel
      if (!model?.path) throw new Error('No active sketch file')
      return model.path
    })
    const writes = await holdEditorWrites(page, path)
    await writes.evaluate((gate) => gate.release())
    const getWriteToFileCalls = () => writes.evaluate((gate) => gate.contents())

    await test.step('Delay the next sketch execution and observe editor saves', async () => {
      await page.evaluate(() => {
        const kclManager = document.querySelector('[data-testid="stream"]')
          ?.playwrightModeling?.behavior.presentation.value?.playwrightModel
        if (!kclManager) throw new Error('No active sketch model')
        const { rustContext } = kclManager
        const originalHackSetProgram =
          rustContext.hackSetProgram.bind(rustContext)
        let shouldDelayNextHackSetProgram = true
        let releaseDelayedHackSetProgram: (() => void) | undefined

        window.addEventListener('release-delayed-sketch-execution', () => {
          releaseDelayedHackSetProgram?.()
        })

        const delayedHackSetProgram: typeof rustContext.hackSetProgram = async (
          ...args
        ) => {
          if (shouldDelayNextHackSetProgram) {
            shouldDelayNextHackSetProgram = false
            window.dispatchEvent(new Event('delayed-sketch-execution-started'))
            await new Promise<void>((resolve) => {
              releaseDelayedHackSetProgram = resolve
            })
          }

          return originalHackSetProgram(...args)
        }

        rustContext.hackSetProgram = delayedHackSetProgram
      })
    })

    await test.step('Copy a sketch line, then edit its endpoint before execution returns', async () => {
      const delayedExecutionStarted = page.evaluate(
        () =>
          new Promise<void>((resolve) => {
            window.addEventListener(
              'delayed-sketch-execution-started',
              () => resolve(),
              { once: true }
            )
          })
      )

      await editor.replaceCodeByTyping('\n}', `\n${copiedLine}\n}`)
      await delayedExecutionStarted
      await editor.expectEditor.toContain(copiedLine)

      await editor.replaceCodeByTyping(
        'end = [var 10mm, var 5mm]',
        'end = [var 10mm, var 8mm]'
      )
      await editor.expectEditor.toContain(editedLine)

      await expect
        .poll(async () => {
          const writeToFileCalls = await getWriteToFileCalls()
          return writeToFileCalls.at(-1) ?? ''
        })
        .toContain(editedLine)
      const writeToFileCountBeforeStaleExecutionReturns = (
        await getWriteToFileCalls()
      ).length

      await page.evaluate(() => {
        window.dispatchEvent(new Event('release-delayed-sketch-execution'))
      })
      await page.waitForTimeout(100)

      const writeToFileCallsAfterStaleExecutionReturns =
        await getWriteToFileCalls()
      expect(writeToFileCallsAfterStaleExecutionReturns).toHaveLength(
        writeToFileCountBeforeStaleExecutionReturns
      )
      expect(writeToFileCallsAfterStaleExecutionReturns.at(-1)).toContain(
        editedLine
      )
    })

    await writes.evaluate((gate) => {
      gate.restore()
    })
    await test.step('The newer endpoint value should still be in the editor', async () => {
      const currentCode = await editor.getCurrentCode()

      expect(currentCode).toContain(editedLine)
      expect(currentCode).not.toContain(copiedLine)
    })
  })

  test('undoing center arcs removes one arc at a time in sketch solve mode', async ({
    page,
    homePage,
    scene,
    cmdBar,
    editor,
    toolbar,
  }) => {
    const pointHandles = page.locator('[data-handle="sketch-point-handle"]')

    await test.step('Set up app with sketch solve mode enabled', async () => {
      await page.setBodyDimensions({ width: 1200, height: 500 })
      await homePage.goToModelingScene()
    })

    await test.step('Start a new sketch and equip center arc', async () => {
      await toolbar.startSketchOnDefaultPlane('Top plane')

      await page.getByRole('button', { name: 'caret down arcs:' }).click()
      await expect(page.getByTestId('dropdown-center-arc')).toBeVisible()
      await page.getByTestId('dropdown-center-arc').click()
    })

    const addCenterArc = async ({
      center,
      start,
      end,
      previousCode,
    }: {
      center: [number, number]
      start: [number, number]
      end: [number, number]
      previousCode: string
    }) => {
      const [clickCenter] = scene.makeMouseHelpers(center[0], center[1], {
        format: 'ratio',
      })
      const [clickStart] = scene.makeMouseHelpers(start[0], start[1], {
        format: 'ratio',
      })
      const [clickEnd] = scene.makeMouseHelpers(end[0], end[1], {
        format: 'ratio',
      })

      await clickCenter()
      await clickStart()
      let nextCode = await waitForCodeChange(page, previousCode)
      await clickEnd()
      nextCode = await waitForCodeChange(page, nextCode)
      return nextCode
    }

    const pressUndo = async () => {
      await page.keyboard.press('ControlOrMeta+z')
    }

    const getCodeCounts = (code: string) => ({
      arcs: (code.match(/arc\(/g) ?? []).length,
      circles: (code.match(/circle\(/g) ?? []).length,
      lines: (code.match(/line\(/g) ?? []).length,
      coincidents: (code.match(/coincident\(/g) ?? []).length,
      tangents: (code.match(/tangent\(/g) ?? []).length,
    })

    let previousCode = await editor.getCurrentCode()
    const codeAfterSketchStart = previousCode

    await test.step('Add three center arcs and undo three times', async () => {
      previousCode = await addCenterArc({
        center: [0.25, 0.4],
        start: [0.35, 0.4],
        end: [0.31, 0.48],
        previousCode,
      })
      await expect
        .poll(async () => getCodeCounts(await editor.getCurrentCode()).arcs)
        .toBe(1)
      const codeAfterArc1 = await editor.getCurrentCode()
      await expect(pointHandles).toHaveCount(3)

      previousCode = await addCenterArc({
        center: [0.55, 0.35],
        start: [0.65, 0.35],
        end: [0.62, 0.43],
        previousCode,
      })
      await expect
        .poll(async () => getCodeCounts(await editor.getCurrentCode()).arcs)
        .toBe(2)
      const codeAfterArc2 = await editor.getCurrentCode()
      await expect(pointHandles).toHaveCount(6)

      previousCode = await addCenterArc({
        center: [0.45, 0.65],
        start: [0.55, 0.65],
        end: [0.52, 0.74],
        previousCode,
      })
      await expect
        .poll(async () => getCodeCounts(await editor.getCurrentCode()).arcs)
        .toBe(3)
      const codeAfterArc3 = await editor.getCurrentCode()
      await expect(pointHandles).toHaveCount(9)

      await pressUndo()
      await expect(page.locator('.cm-content')).not.toHaveText(codeAfterArc3, {
        useInnerText: true,
      })
      const codeAfterUndo1 = await editor.getCurrentCode()
      expect(normaliseCode(codeAfterUndo1)).toBe(normaliseCode(codeAfterArc2))
      expect((codeAfterUndo1.match(/arc\(/g) ?? []).length).toBe(2)
      expect(
        (codeAfterUndo1.match(/sketch\(on\s*=\s*XY\)\s*\{/g) ?? []).length
      ).toBe(1)
      await expect(pointHandles).toHaveCount(6)

      await pressUndo()
      await expect(page.locator('.cm-content')).not.toHaveText(codeAfterUndo1, {
        useInnerText: true,
      })
      const codeAfterUndo2 = await editor.getCurrentCode()
      expect(normaliseCode(codeAfterUndo2)).toBe(normaliseCode(codeAfterArc1))
      expect((codeAfterUndo2.match(/arc\(/g) ?? []).length).toBe(1)
      expect(
        (codeAfterUndo2.match(/sketch\(on\s*=\s*XY\)\s*\{/g) ?? []).length
      ).toBe(1)
      await expect(pointHandles).toHaveCount(3)

      await pressUndo()
      await expect(page.locator('.cm-content')).not.toHaveText(codeAfterUndo2, {
        useInnerText: true,
      })
      const codeAfterUndo3 = await editor.getCurrentCode()
      expect(normaliseCode(codeAfterUndo3)).toBe(
        normaliseCode(codeAfterSketchStart)
      )
      expect((codeAfterUndo3.match(/arc\(/g) ?? []).length).toBe(0)
      expect(
        (codeAfterUndo3.match(/sketch\(on\s*=\s*XY\)\s*\{/g) ?? []).length
      ).toBe(1)
      await expect(pointHandles).toHaveCount(0)

      previousCode = await addCenterArc({
        center: [0.25, 0.4],
        start: [0.35, 0.4],
        end: [0.31, 0.48],
        previousCode: codeAfterUndo3,
      })
      const codeAfterAddingNewArcPostUndo = previousCode
      expect(normaliseCode(codeAfterAddingNewArcPostUndo)).toBe(
        normaliseCode(codeAfterArc1)
      )
      expect((codeAfterAddingNewArcPostUndo.match(/arc\(/g) ?? []).length).toBe(
        1
      )
      expect(
        (
          codeAfterAddingNewArcPostUndo.match(/sketch\(on\s*=\s*XY\)\s*\{/g) ??
          []
        ).length
      ).toBe(1)

      await toolbar.lineBtn.click()
      await expect(toolbar.lineBtn).toHaveAttribute('aria-pressed', 'true')

      const [line1Start] = scene.makeMouseHelpers(0.62, 0.3, {
        format: 'ratio',
      })
      const [line1End] = scene.makeMouseHelpers(0.72, 0.3, {
        format: 'ratio',
      })
      const [line2End] = scene.makeMouseHelpers(0.72, 0.42, {
        format: 'ratio',
      })
      const [line3End] = scene.makeMouseHelpers(0.62, 0.42, {
        format: 'ratio',
      })

      await line1Start()
      previousCode = await waitForCodeChange(
        page,
        codeAfterAddingNewArcPostUndo
      )

      await line1End()
      previousCode = await waitForCodeChange(page, previousCode)
      let counts = getCodeCounts(previousCode)
      expect(counts.arcs).toBe(1)
      expect(counts.lines).toBe(1)
      expect(counts.coincidents).toBe(0)
      await expect(pointHandles).toHaveCount(5)

      await line2End()
      previousCode = await waitForCodeChange(page, previousCode)
      counts = getCodeCounts(previousCode)
      expect(counts.lines).toBe(2)
      expect(counts.coincidents).toBe(1)
      await expect(pointHandles).toHaveCount(7)

      await line3End()
      previousCode = await waitForCodeChange(page, previousCode)
      await expect
        .poll(async () => getCodeCounts(await editor.getCurrentCode()))
        .toMatchObject({ lines: 3, coincidents: 2 })
      await expect(pointHandles).toHaveCount(9)

      await toolbar.lineBtn.click()
      await expect(toolbar.lineBtn).toHaveAttribute('aria-pressed', 'false')

      const codeAfterUnequipLineTool = await editor.getCurrentCode()
      counts = getCodeCounts(codeAfterUnequipLineTool)
      expect(counts.lines).toBe(3)
      expect(counts.coincidents).toBe(2)

      const pointHandleCountBeforeLineUndo = await pointHandles.count()

      await pressUndo()
      const codeAfterLineUndo = await editor.getCurrentCode()
      counts = getCodeCounts(codeAfterLineUndo)
      expect(counts.arcs).toBe(1)
      expect(counts.lines).toBe(2)
      expect(counts.coincidents).toBe(1)
      await expect(pointHandles).toHaveCount(pointHandleCountBeforeLineUndo - 2)

      await pressUndo()
      const codeAfterSecondLineUndo = await editor.getCurrentCode()
      counts = getCodeCounts(codeAfterSecondLineUndo)
      expect(counts.arcs).toBe(1)
      expect(counts.lines).toBe(1)
      expect(counts.coincidents).toBe(0)
      await expect(pointHandles).toHaveCount(pointHandleCountBeforeLineUndo - 4)

      await toolbar.lineBtn.click()
      await expect(toolbar.lineBtn).toHaveAttribute('aria-pressed', 'true')

      const [newLineStart] = scene.makeMouseHelpers(0.72, 0.3, {
        format: 'ratio',
      })
      const [newLineEnd] = scene.makeMouseHelpers(0.8, 0.38, {
        format: 'ratio',
      })

      await newLineStart()
      previousCode = await waitForCodeChange(page, codeAfterSecondLineUndo)

      await newLineEnd()
      previousCode = await waitForCodeChange(page, previousCode)

      await toolbar.lineBtn.click()
      await expect(toolbar.lineBtn).toHaveAttribute('aria-pressed', 'false')

      const codeAfterAddingLinePostUndo = await editor.getCurrentCode()
      counts = getCodeCounts(codeAfterAddingLinePostUndo)
      expect(counts.arcs).toBe(1)
      expect(counts.lines).toBe(2)
      expect(counts.coincidents).toBe(1)
      expect(
        (codeAfterAddingLinePostUndo.match(/sketch\(on\s*=\s*XY\)\s*\{/g) ?? [])
          .length
      ).toBe(1)
      await expect(pointHandles).toHaveCount(pointHandleCountBeforeLineUndo - 2)

      const codeBeforePointDrag = await editor.getCurrentCode()
      const pointDragCountsBefore = getCodeCounts(codeBeforePointDrag)
      const pointHandleCountBeforePointDrag = await pointHandles.count()
      const firstPointHandleBox = await pointHandles.first().boundingBox()
      expect(firstPointHandleBox).not.toBeNull()
      if (!firstPointHandleBox) {
        throw new Error('Expected first point handle to have a bounding box')
      }

      const firstPointHandleX =
        firstPointHandleBox.x + firstPointHandleBox.width / 2
      const firstPointHandleY =
        firstPointHandleBox.y + firstPointHandleBox.height / 2

      await page.mouse.move(firstPointHandleX, firstPointHandleY)
      await page.mouse.down()
      await page.mouse.move(firstPointHandleX + 40, firstPointHandleY + 30, {
        steps: 5,
      })
      await page.mouse.up()
      await page.waitForTimeout(300)

      const codeAfterPointDrag = await waitForCodeChange(
        page,
        codeBeforePointDrag
      )
      counts = getCodeCounts(codeAfterPointDrag)
      expect(normaliseCode(codeAfterPointDrag)).not.toBe(
        normaliseCode(codeBeforePointDrag)
      )
      expect(counts).toEqual(pointDragCountsBefore)
      await expect(pointHandles).toHaveCount(pointHandleCountBeforePointDrag)

      await pressUndo()
      const codeAfterPointDragUndo = await editor.getCurrentCode()
      expect(normaliseCode(codeAfterPointDragUndo)).toBe(
        normaliseCode(codeBeforePointDrag)
      )
      await expect(pointHandles).toHaveCount(pointHandleCountBeforePointDrag)

      const circleCodeBefore = await editor.getCurrentCode()
      const circleCountsBefore = getCodeCounts(circleCodeBefore)
      const circlePointHandlesBefore = pointHandleCountBeforePointDrag

      await toolbar.circleBtn.click()
      await expect(toolbar.circleBtn).toHaveAttribute('aria-pressed', 'true')

      const [circleCenterClick] = scene.makeMouseHelpers(0.24, 0.72, {
        format: 'ratio',
      })
      const [circleRadiusClick] = scene.makeMouseHelpers(0.31, 0.8, {
        format: 'ratio',
      })

      await circleCenterClick()
      previousCode = await waitForCodeChange(page, circleCodeBefore)
      await circleRadiusClick()
      const circleCodeAfter = await waitForCodeChange(page, previousCode)
      counts = getCodeCounts(circleCodeAfter)
      expect(counts.circles).toBe(circleCountsBefore.circles + 1)
      expect(await pointHandles.count()).toBeGreaterThan(
        circlePointHandlesBefore
      )

      const expectRestoredSketch = async (
        codeBefore: string,
        handlesBefore: number
      ) => {
        let restoredCount = 0
        await expect
          .poll(async () => {
            const code = await editor.getCurrentCode()
            expect(normaliseCode(code)).toBe(normaliseCode(codeBefore))
            restoredCount = await pointHandles.count()
            return Math.abs(restoredCount - handlesBefore)
          })
          .toBeLessThanOrEqual(1)
        return restoredCount
      }

      await pressUndo()
      const tangentialPointHandlesBefore = await expectRestoredSketch(
        circleCodeBefore,
        circlePointHandlesBefore
      )

      const tangentialCodeBefore = await editor.getCurrentCode()
      const tangentialCountsBefore = getCodeCounts(tangentialCodeBefore)

      await toolbar.selectTangentialArc()

      const [tangentialStartClick] = scene.makeMouseHelpers(0.8, 0.38, {
        format: 'ratio',
      })
      const [tangentialEndClick] = scene.makeMouseHelpers(0.88, 0.48, {
        format: 'ratio',
      })

      await tangentialStartClick()
      previousCode = await waitForCodeChange(page, tangentialCodeBefore)
      await tangentialEndClick()
      const tangentialCodeAfter = await waitForCodeChange(page, previousCode)
      counts = getCodeCounts(tangentialCodeAfter)
      expect(counts.arcs).toBe(tangentialCountsBefore.arcs + 1)
      expect(counts.coincidents).toBe(tangentialCountsBefore.coincidents + 1)
      expect(counts.tangents).toBe(tangentialCountsBefore.tangents + 1)
      expect(await pointHandles.count()).toBeGreaterThan(
        tangentialPointHandlesBefore
      )

      await pressUndo()
      const threePointHandlesBefore = await expectRestoredSketch(
        tangentialCodeBefore,
        tangentialPointHandlesBefore
      )

      const threePointCodeBefore = await editor.getCurrentCode()
      const threePointCountsBefore = getCodeCounts(threePointCodeBefore)

      await toolbar.selectThreePointArc()

      const [threePointStartClick] = scene.makeMouseHelpers(0.34, 0.58, {
        format: 'ratio',
      })
      const [threePointThroughClick] = scene.makeMouseHelpers(0.42, 0.48, {
        format: 'ratio',
      })
      const [threePointEndClick] = scene.makeMouseHelpers(0.5, 0.58, {
        format: 'ratio',
      })

      await threePointStartClick()
      previousCode = await waitForCodeChange(page, threePointCodeBefore)
      await threePointThroughClick()
      previousCode = await waitForCodeChange(page, previousCode)
      await threePointEndClick()
      const threePointCodeAfter = await waitForCodeChange(page, previousCode)
      counts = getCodeCounts(threePointCodeAfter)
      expect(counts.arcs).toBe(threePointCountsBefore.arcs + 1)
      expect(counts.coincidents).toBe(threePointCountsBefore.coincidents)
      expect(await pointHandles.count()).toBeGreaterThan(
        threePointHandlesBefore
      )

      await pressUndo()
      await expectRestoredSketch(threePointCodeBefore, threePointHandlesBefore)
    })
  })

  test('constraints can be added and undone one at a time in sketch solve mode', async ({
    page,
    homePage,
    scene,
    cmdBar,
    editor,
    toolbar,
  }) => {
    const CONSTRAINT_TEST_CODE = `sketch001 = sketch(on = XY) {
  line1 = line(start = [var -11.38mm, var 3.66mm], end = [var -11.5mm, var 0.43mm])
  line2 = line(start = [var -10.75mm, var 2.17mm], end = [var -9.21mm, var 2.05mm])
  line3 = line(start = [var -10.86mm, var 0.39mm], end = [var -9.48mm, var 0.39mm])
  line4 = line(start = [var -7.79mm, var 0.28mm], end = [var -7.75mm, var 1.93mm])
  arc(start = [var -7.33mm, var 3.65mm], end = [var -7.75mm, var 2.6mm], center = [var -6.01mm, var 2.52mm])
  line5 = line(start = [var -5.15mm, var 1.14mm], end = [var -4.36mm, var 2.87mm])
  line6 = line(start = [var -3.73mm, var 2.87mm], end = [var -2.98mm, var 0.91mm])
  line7 = line(start = [var -1.76mm, var 3.42mm], end = [var -1.76mm, var 1.22mm])
  line8 = line(start = [var -1.28mm, var 2.32mm], end = [var 0.06mm, var 3.35mm])
  line9 = line(start = [var 2.31mm, var 3.27mm], end = [var 1.91mm, var 0.16mm])
  line10 = line(start = [var 2.98mm, var 1.73mm], end = [var 3.05mm, var 2.64mm])
  line(start = [var 5.18mm, var 2.68mm], end = [var 7mm, var 1.1mm])
  line11 = line(start = [var 7.31mm, var 2.87mm], end = [var 8.89mm, var 1.38mm])
  point(at = [var -11.14mm, var -3.58mm])
  line12 = line(start = [var -8.74mm, var -2.36mm], end = [var -7.36mm, var -4.33mm])
  line13 = line(start = [var -5.7mm, var -2.24mm], end = [var -4.71mm, var -3.98mm])
  line(start = [var -3.49mm, var -2.36mm], end = [var -2.35mm, var -4.61mm])
  line14 = line(start = [var -0.85mm, var -2.17mm], end = [var 0.89mm, var -4.21mm])
}
`

    await test.step('Set up app with existing sketch code in sketch solve mode', async () => {
      await page.setBodyDimensions({ width: 1400, height: 900 })
      await homePage.goToModelingScene()
      await scene.waitForExecutionDoneAfter(() =>
        editor.replaceCode('', CONSTRAINT_TEST_CODE)
      )
      await resetView(scene)
      await editor.expectEditor.toContain('sketch001 = sketch(on = XY) {')
    })

    await test.step('Enter sketch edit mode', async () => {
      await toolbar.openFeatureTreePane()
      await expect(page.getByText('Building feature tree')).not.toBeVisible({
        timeout: 10000,
      })
      const sketchOperation = await toolbar.getFeatureTreeOperation(
        'sketch001',
        0
      )
      await sketchOperation.dblclick()
      await page.waitForTimeout(600)
      await expect(toolbar.exitSketchBtn).toBeEnabled()
    })

    const pressUndo = async () => {
      await page.keyboard.press('ControlOrMeta+z')
    }

    const clickMidpoint = async (id1: string, id2: string) => {
      const midpoint = await getMidpointBetweenSegments(scene, id1, id2)
      await page.mouse.click(midpoint.x, midpoint.y)
    }

    const clickPoint = async (segmentId: string) => {
      await clickSegmentById(page, scene, segmentId)
    }

    const initialCode = await editor.getCurrentCode()
    const getHandleIds = async () =>
      await page
        .locator('[data-segment_id]')
        .evaluateAll((els) =>
          els
            .map((el) => el.getAttribute('data-segment_id'))
            .filter((value): value is string => Boolean(value))
        )
    const initialHandleIds = await getHandleIds()

    const expectBackToInitialCode = async (changedCode: string) => {
      await pressUndo()
      const undoneCode = await waitForCodeChange(page, changedCode)
      expect(normaliseCode(undoneCode)).toBe(normaliseCode(initialCode))
      await expect
        .poll(async () => JSON.stringify(await getHandleIds()), {
          timeout: 10000,
        })
        .toBe(JSON.stringify(initialHandleIds))
    }

    const applyConstraintStep = async ({
      label,
      select,
      apply,
      assertChanged,
      applyBeforeSelect = false,
      cleanupAfterStep,
    }: {
      label: string
      select: () => Promise<void>
      apply: () => Promise<void>
      assertChanged: (code: string) => void
      applyBeforeSelect?: boolean
      cleanupAfterStep?: () => Promise<void>
    }) => {
      await test.step(label, async () => {
        await scene.clickNoWhere()
        const codeBefore = await editor.getCurrentCode()
        expect(normaliseCode(codeBefore)).toBe(normaliseCode(initialCode))

        if (applyBeforeSelect) {
          await apply()
          await select()
        } else {
          await select()
          await apply()
        }

        const changedCode = await waitForCodeChange(page, codeBefore)
        assertChanged(changedCode)
        await expectNoUnsupportedSelectionToast(page)

        await expectBackToInitialCode(changedCode)
        await scene.clickNoWhere()
        if (cleanupAfterStep) {
          await cleanupAfterStep()
        } else if (applyBeforeSelect) {
          await page.keyboard.press('Escape')
        }
      })
    }

    await applyConstraintStep({
      label: 'coincident 1',
      select: async () => {
        await clickPoint('5')
        await clickMidpoint('2', '3')
      },
      apply: async () => {
        await selectSketchSolveConstraintFromDropdown(page, 'coincident')
      },
      applyBeforeSelect: true,
      assertChanged: (code) => {
        expect((code.match(/coincident\(/g) ?? []).length).toBe(1)
      },
    })

    await applyConstraintStep({
      label: 'coincident 2',
      select: async () => {
        await clickPoint('3')
        await clickPoint('8')
      },
      apply: async () => {
        await selectSketchSolveConstraintFromDropdown(page, 'coincident')
      },
      applyBeforeSelect: true,
      assertChanged: (code) => {
        expect((code.match(/coincident\(/g) ?? []).length).toBe(1)
      },
    })

    await applyConstraintStep({
      label: 'coincident 3 points',
      select: async () => {
        await clickPoint('3')
        await clickPoint('8')
        await clickPoint('11')
      },
      apply: async () => {
        await page.getByTestId('coincident').click()
      },
      assertChanged: (code) => {
        expect((code.match(/coincident\(/g) ?? []).length).toBe(1)
        expect(code).toMatch(/coincident\(\[[^\]]*,[^\]]*,[^\]]+\]\)/)
      },
    })

    await applyConstraintStep({
      label: 'tangent',
      select: async () => {
        await clickMidpoint('11', '12')
        await clickMidpoint('14', '15')
      },
      apply: async () => {
        await selectSketchSolveConstraintFromDropdown(page, 'Tangent')
      },
      applyBeforeSelect: true,
      assertChanged: (code) => {
        expect((code.match(/tangent\(/g) ?? []).length).toBe(1)
      },
    })

    await applyConstraintStep({
      label: 'parallel',
      select: async () => {
        await clickMidpoint('18', '19')
        await clickMidpoint('21', '22')
      },
      apply: async () => {
        await selectSketchSolveConstraintFromDropdown(page, 'Parallel')
      },
      applyBeforeSelect: true,
      assertChanged: (code) => {
        expect((code.match(/parallel\(/g) ?? []).length).toBe(1)
      },
    })

    await applyConstraintStep({
      label: 'perpendicular',
      select: async () => {
        await clickMidpoint('24', '25')
        await clickMidpoint('27', '28')
      },
      apply: async () => {
        await selectSketchSolveConstraintFromDropdown(page, 'Perpendicular')
      },
      applyBeforeSelect: true,
      assertChanged: (code) => {
        expect((code.match(/perpendicular\(/g) ?? []).length).toBe(1)
      },
    })

    await applyConstraintStep({
      label: 'equal length',
      select: async () => {
        await clickMidpoint('30', '31')
        await clickMidpoint('33', '34')
      },
      apply: async () => {
        await selectSketchSolveConstraintFromDropdown(page, 'equalLength')
      },
      applyBeforeSelect: true,
      assertChanged: (code) => {
        expect((code.match(/equalLength\(/g) ?? []).length).toBe(1)
      },
    })

    await applyConstraintStep({
      label: 'vertical',
      select: async () => {
        await clickMidpoint('36', '37')
      },
      apply: async () => {
        await selectSketchSolveConstraintFromDropdown(page, 'vertical')
      },
      applyBeforeSelect: true,
      assertChanged: (code) => {
        expect((code.match(/vertical\(/g) ?? []).length).toBe(1)
      },
    })

    await applyConstraintStep({
      label: 'horizontal',
      select: async () => {
        await clickMidpoint('39', '40')
      },
      apply: async () => {
        await selectSketchSolveConstraintFromDropdown(page, 'Horizontal')
      },
      applyBeforeSelect: true,
      assertChanged: (code) => {
        expect((code.match(/horizontal\(/g) ?? []).length).toBe(1)
      },
    })

    await applyConstraintStep({
      label: 'fixed',
      select: async () => {
        await clickPoint('42')
      },
      apply: async () => {
        await selectSketchSolveConstraintFromDropdown(page, 'Fixed')
      },
      applyBeforeSelect: true,
      assertChanged: (code) => {
        expect(code).toMatch(/fixed\(|coincident\(/)
      },
    })

    await applyConstraintStep({
      label: 'length',
      select: async () => {
        await clickMidpoint('43', '44')
      },
      apply: async () => {
        await page.getByTestId('Dimension').click()
      },
      assertChanged: (code) => {
        expect((code.match(/distance\(/g) ?? []).length).toBe(1)
      },
    })

    await applyConstraintStep({
      label: 'construction',
      select: async () => {
        await clickMidpoint('52', '53')
      },
      apply: async () => {
        await page.getByTestId('construction').click()
      },
      assertChanged: (code) => {
        expect(code).toContain('construction = true')
      },
    })
  })

  test('trim operations can be undone in sketch solve mode', async ({
    page,
    homePage,
    scene,
    cmdBar,
    editor,
    toolbar,
  }) => {
    const TRIM_TEST_CODE = `sketch001 = sketch(on = YZ) {
  line1 = line(start = [var -8.66mm, var 2.52mm], end = [var -8.77mm, var -2.76mm])
  line(start = [var -6.49mm, var 2.4mm], end = [var -6.45mm, var -2.72mm])
  line2 = line(start = [var -10mm, var -0.31mm], end = [var -5.38mm, var 0.2mm])
  line3 = line(start = [var 4.47mm, var 1.73mm], end = [var 4.12mm, var -3.03mm])
  line4 = line(start = [var 2.27mm, var -2.4mm], end = [var 6.25mm, var 1.1mm])
  line5 = line(start = [var 5.26mm, var -3.98mm], end = [var 8.06mm, var 0.35mm])
  line6 = line(start = [var 7.23mm, var -3.78mm], end = [var 5.7mm, var -2.52mm])
}
`
    const pointHandles = page.locator('[data-handle="sketch-point-handle"]')

    await test.step('Set up app with trim fixture in sketch solve mode', async () => {
      await page.setBodyDimensions({ width: 1400, height: 900 })
      await homePage.goToModelingScene()
      await scene.waitForExecutionDoneAfter(() =>
        editor.replaceCode('', TRIM_TEST_CODE)
      )
      await resetView(scene)
      await editor.expectEditor.toContain('sketch001 = sketch(on = YZ) {')
    })

    await test.step('Enter sketch edit mode and equip trim tool', async () => {
      await toolbar.openFeatureTreePane()
      await expect(page.getByText('Building feature tree')).not.toBeVisible({
        timeout: 10000,
      })
      const sketchOperation = await toolbar.getFeatureTreeOperation(
        'sketch001',
        0
      )
      await sketchOperation.dblclick()
      await page.waitForTimeout(600)
      await expect(toolbar.exitSketchBtn).toBeEnabled()
      await page.getByTestId('trim').click()
    })

    const pressUndo = async () => {
      await page.keyboard.press('ControlOrMeta+z')
    }
    const getHandleIds = async () =>
      await page
        .locator('[data-segment_id]')
        .evaluateAll((els) =>
          els
            .map((el) => el.getAttribute('data-segment_id'))
            .filter((value): value is string => Boolean(value))
        )

    const initialCode = await editor.getCurrentCode()
    const initialHandleCount = await pointHandles.count()
    const initialHandleIds = await getHandleIds()

    await test.step('Trim first region and undo', async () => {
      await dragBetweenRatios(page, scene, [0.1467, 0.4583], [0.1454, 0.5452])

      const trimmedCode = await waitForCodeChange(page, initialCode)
      expect(normaliseCode(trimmedCode)).not.toBe(normaliseCode(initialCode))

      const handleCountAfterTrim = await pointHandles.count()
      const handleIdsAfterTrim = await getHandleIds()
      expect(
        handleCountAfterTrim !== initialHandleCount ||
          normaliseCode(handleIdsAfterTrim.join(',')) !==
            normaliseCode(initialHandleIds.join(','))
      ).toBe(true)

      await pressUndo()
      const undoneCode = await waitForCodeChange(page, trimmedCode)
      expect(normaliseCode(undoneCode)).toBe(normaliseCode(initialCode))
      await expect(pointHandles).toHaveCount(initialHandleCount)
    })

    await test.step('Trim second region and undo', async () => {
      const codeBeforeSecondTrim = await editor.getCurrentCode()
      expect(normaliseCode(codeBeforeSecondTrim)).toBe(
        normaliseCode(initialCode)
      )

      await dragBetweenRatios(page, scene, [0.6697, 0.469], [0.8689, 0.5833])

      const trimmedCode = await waitForCodeChange(page, codeBeforeSecondTrim)
      expect(normaliseCode(trimmedCode)).not.toBe(
        normaliseCode(codeBeforeSecondTrim)
      )

      await pressUndo()
      const undoneCode = await waitForCodeChange(page, trimmedCode)
      expect(normaliseCode(undoneCode)).toBe(normaliseCode(initialCode))
    })
  })

  const square = `sketch001 = sketch(on = XZ) {
  line1 = line(start = [var -2.05mm, var -1.99mm], end = [var 2.1mm, var -1.99mm])
  line2 = line(start = [var 2.1mm, var -1.99mm], end = [var 2.1mm, var 2.23mm])
  line3 = line(start = [var 2.1mm, var 2.23mm], end = [var -2.05mm, var 2.23mm])
  line4 = line(start = [var -2.05mm, var 2.23mm], end = [var -2.05mm, var -1.99mm])
  coincident([line1.end, line2.start])
  coincident([line2.end, line3.start])
  coincident([line3.end, line4.start])
  coincident([line4.end, line1.start])
  parallel([line2, line4])
  parallel([line3, line1])
  perpendicular([line1, line2])
  horizontal(line3)
}`

  const squareInches = withDefaultLengthUnitInches(square)

  test(`can extrude sketch regions`, async ({
    page,
    homePage,
    scene,
    modelingDialog,
    editor,
    toolbar,
  }) => {
    await test.step('Set up scene with a closed sketch block', async () => {
      await page.setBodyDimensions({ width: 1200, height: 500 })
      await homePage.goToModelingScene()
      await scene.waitForExecutionDoneAfter(() =>
        editor.replaceCode('', square)
      )
      await editor.expectEditor.toContain('sketch001 = sketch(on = XZ) {')
    })

    await test.step('Extrude region by clicking center', async () => {
      // Keep the region clear of the modeling dialog on narrow scene panes.
      await editor.closePane()
      // The 4 mm square can occupy just a few pixels after framing the default planes.
      await scene.moveCameraTo({ x: 0, y: -12, z: 0 })
      await toolbar.extrudeButton.click()
      const [clickCenter] = await scene.makeSelectionHelpers({
        kind: 'face',
        index: 0,
      })
      await clickCenter()
      await expect(modelingDialog.selection('Profiles')).toHaveText('1 region')
      await modelingDialog.selection('Profiles').click()

      await expect(modelingDialog.input('length')).toHaveText('5')

      await expect(modelingDialog.submitButton).toBeEnabled()
      await modelingDialog.submit()
    })

    await test.step('Expect extrusion', async () => {
      await scene.settled()
      await editor.openPane()
      await editor.expectEditor.toContain('hidden001 = hide(sketch001)')
      await editor.expectEditor.toContain(
        'region(segments = [sketch001.line4, sketch001.line1])'
      )
      await editor.expectEditor.toContain(
        'extrude001 = extrude(region001, length = 5)'
      )
      await expect(
        page.locator('.cm-lint-marker-error').first()
      ).not.toBeInViewport()
    })

    await test.step('Remove extrude from feature tree', async () => {
      await toolbar.openFeatureTreePane()
      const extrudeOp = toolbar.featureTreePane
        .getByRole('button', { name: /^(Extrude|extrude001)$/ })
        .first()
      await expect(extrudeOp).toBeVisible()
      await toolbar.removeFeatureTreeOperation(extrudeOp)
      await scene.settled()
      await editor.expectEditor.not.toContain('extrude(')
    })

    await test.step('Remove region from feature tree and expect original code', async () => {
      await toolbar.openFeatureTreePane()
      const regionOp = toolbar.featureTreePane
        .getByRole('button', { name: /^(Region|region001)$/ })
        .first()
      await expect(regionOp).toBeVisible()
      await toolbar.removeFeatureTreeOperation(regionOp)
      await scene.settled()
      await editor.expectEditor.not.toContain('region(')
      await editor.expectEditor.toContain(square, { shouldNormalise: true })
    })
  })

  test(`can extrude sketch regions with defaultLengthUnit = inches`, async ({
    page,
    homePage,
    scene,
    modelingDialog,
    editor,
    toolbar,
  }) => {
    await test.step('Set up scene with a closed sketch block in inches', async () => {
      await page.setBodyDimensions({ width: 1200, height: 500 })
      await homePage.goToModelingScene()
      await scene.waitForExecutionDoneAfter(() =>
        editor.replaceCode('', squareInches)
      )
      await editor.expectEditor.toContain('@settings(defaultLengthUnit = in')
      await editor.expectEditor.toContain('sketch001 = sketch(on = XZ) {')
    })

    await test.step('Extrude region by clicking center', async () => {
      // Keep the region clear of the modeling dialog on narrow scene panes.
      await editor.closePane()
      // The 4 mm square can occupy just a few pixels after framing the default planes.
      await scene.moveCameraTo({ x: 0, y: -12, z: 0 })
      await toolbar.extrudeButton.click()
      const [clickCenter] = await scene.makeSelectionHelpers({
        kind: 'face',
        index: 0,
      })
      await clickCenter()
      await expect(modelingDialog.selection('Profiles')).toHaveText('1 region')
      await modelingDialog.selection('Profiles').click()

      await expect(modelingDialog.input('length')).toHaveText('5')

      await expect(modelingDialog.submitButton).toBeEnabled()
      await modelingDialog.submit()
    })

    await test.step('Expect extrusion with inches as the default unit', async () => {
      await scene.settled()
      await editor.openPane()
      await editor.expectEditor.toContain('hidden001 = hide(sketch001)')
      await editor.expectEditor.toContain(
        'region(segments = [sketch001.line4, sketch001.line1])'
      )
      await editor.expectEditor.toContain(
        'extrude001 = extrude(region001, length = 5)'
      )
      await expect(
        page.locator('.cm-lint-marker-error').first()
      ).not.toBeInViewport()
    })
  })

  test(`can sketch on extrude cap`, async ({
    page,
    homePage,
    scene,
    cmdBar,
    editor,
    toolbar,
  }) => {
    const code = `${square}
hidden001 = hide(sketch001)
region001 = region(point = [0.025mm, -1.9875mm], sketch = sketch001)
extrude001 = extrude(region001, length = 5)`

    await test.step('Set up the app with initial code and enable sketch solve mode', async () => {
      await page.setBodyDimensions({ width: 1200, height: 1000 })

      await homePage.goToModelingScene()
      await scene.waitForExecutionDoneAfter(() => editor.replaceCode('', code))
      if (
        await page
          .getByTestId('stream')
          .evaluate(
            (element) => element.playwrightScene!.presentation === 'local'
          )
      ) {
        // Frame the small body from its end-cap/top side before showing planes.
        await scene.moveCameraTo(
          { x: 7, y: -12, z: 7 },
          { x: 0, y: -2.5, z: 0 }
        )
      } else {
        await scene.moveCameraTo(
          { x: 0, y: -25, z: 1 },
          { x: 0, y: -2.5, z: 0 }
        )
      }
    })

    const before = await editor.getCurrentCode()
    await test.step('Start sketch and click center face', async () => {
      await toolbar.startSketchPlaneSelection()
      const [clickCenter] = await scene.makeSelectionHelpers({
        kind: 'face',
        index: 2,
      })
      await clickCenter()
    })

    await test.step('Expect sketch on end cap', async () => {
      await expect(toolbar.exitSketchBtn).toBeEnabled()
      await editor.expectEditor.toContain(
        `
        face001 = faceOf(extrude001, face = END)
        sketch002 = sketch(on = face001) {
        }`,
        { shouldNormalise: true }
      )
    })

    await test.step('Exiting without drawing removes the sketch and its face reference', async () => {
      await toolbar.exitSketch()
      await expect.poll(() => editor.getCurrentCode()).toBe(before)
    })
  })

  test(`can sketch on extrude wall`, async ({
    page,
    homePage,
    scene,
    cmdBar,
    editor,
    toolbar,
  }) => {
    const code = `sketch001 = startSketchOn(XZ)
profile001 = startProfile(sketch001, at = [-2.05mm, -1.99mm])
  |> line(endAbsolute = [2.1mm, -1.99mm], tag = $line1)
  |> line(endAbsolute = [2.1mm, 2.23mm], tag = $line2)
  |> line(endAbsolute = [-2.05mm, 2.23mm], tag = $line3)
  |> close(tag = $line4)
extrude001 = extrude(profile001, length = 5)`

    await test.step('Set up the app with initial code and enable sketch solve mode', async () => {
      await page.setBodyDimensions({ width: 1200, height: 1000 })

      await homePage.goToModelingScene()
      await scene.waitForExecutionDoneAfter(() => editor.replaceCode('', code))
      if (
        await page
          .getByTestId('stream')
          .evaluate(
            (element) => element.playwrightScene!.presentation === 'local'
          )
      ) {
        // Frame the small body from its end-cap/top side before showing planes.
        await scene.moveCameraTo(
          { x: 7, y: -12, z: 7 },
          { x: 0, y: -2.5, z: 0 }
        )
      } else {
        await scene.moveCameraTo(
          { x: 0, y: -20, z: 25 },
          { x: 0, y: -2.5, z: 2.23 }
        )
      }
    })

    await test.step('Start sketch and click top face', async () => {
      await toolbar.startSketchPlaneSelection()
      const [clickAboveCenter] = await scene.makeSelectionHelpers({
        kind: 'face',
        index: 1,
      })
      await clickAboveCenter()
    })

    await test.step('Expect sketch on wall', async () => {
      await expect(toolbar.exitSketchBtn).toBeEnabled()
      await editor.expectEditor.toContain(
        `
        sketch002 = sketch(on = faceOf(extrude001, face = line3)) {
        }`,
        { shouldNormalise: true }
      )
    })
  })

  test('starts a sketch block on an extruded sketch-block wall', async ({
    page,
    homePage,
    scene,
    cmdBar,
    editor,
    toolbar,
  }) => {
    const code = `@settings(defaultLengthUnit = mm)

sketch001 = sketch(on = XY) {
  bottom = line(start = [0, 0], end = [30, 0])
  right = line(start = [30, 0], end = [30, 20])
  top = line(start = [30, 20], end = [0, 20])
  left = line(start = [0, 20], end = [0, 0])
}
region001 = region(point = [15, 10], sketch = sketch001)
body001 = extrude(region001, length = 12, tagEnd = $endCap)
hide(sketch001)`

    await page.setBodyDimensions({ width: 1200, height: 800 })
    await homePage.goToModelingScene()
    await scene.waitForExecutionDoneAfter(() => editor.replaceCode('', code))
    await editor.expectEditor.toContain('body001 = extrude')
    await scene.moveCameraTo(
      { x: 43.8, y: -79.54, z: 9.08 },
      { x: 15, y: 0, z: 6 }
    )

    const [clickWall] = scene.makeMouseHelpers(0.5373, 0.4864, {
      format: 'ratio',
    })
    await toolbar.startSketchPlaneSelection()
    await expect(
      page.getByText('Select a plane or face to start sketching.')
    ).toBeVisible()
    await toolbar.openFeatureTreePane()
    await toolbar.getDefaultPlaneVisibilityButton('XZ').locator('..').hover()
    await toolbar.getDefaultPlaneVisibilityButton('XZ').click()
    await expect(
      toolbar
        .getDefaultPlaneVisibilityButton('XZ')
        .locator('[aria-label="eye crossed out"]')
    ).toBeVisible()
    await clickWall()

    await expect(toolbar.exitSketchBtn).toBeEnabled()
    await editor.expectEditor.toContain(
      'face001 = faceOf(body001, face = region001.tags.bottom)'
    )
    await editor.expectEditor.toContain('sketch002 = sketch(on = face001)')
  })

  test(
    'edits a sketch on a plane returned by planeOf',
    { tag: '@browsers' },
    async ({ page, homePage, scene, editor, toolbar }) => {
      const code = `@settings(kclVersion = 3.0)
base = sketch(on = YZ) {
  circle1 = circle(center = [0mm, 0mm], start = [5mm, 0mm])
}
profile = region(segments = [base.circle1])
cylinder = extrude(profile, length = 10mm)
endPlane = planeOf(cylinder, face = END)
detail = sketch(on = endPlane) {
  point(at = [var 1mm, var 2mm])
}`

      await homePage.goToModelingScene()
      await scene.waitForExecutionDoneAfter(() =>
        editor.replaceCodeByTyping('', code)
      )
      await page.getByText('detail = sketch(on = endPlane)').click()
      await page.getByRole('button', { name: 'Edit Sketch' }).click()

      await expect(toolbar.exitSketchBtn).toBeEnabled()
      await expect(
        page.locator('[data-handle="sketch-point-handle"]')
      ).toHaveCount(1)
    }
  )

  test(
    'keeps an existing empty sketch when leaving edit mode',
    { tag: '@browsers' },
    async ({ page, homePage, scene, editor, toolbar }) => {
      const code = `@settings(kclVersion = 3.0)

sketch001 = sketch(on = XY) {
}`
      await homePage.goToModelingScene()
      await scene.settled()
      await scene.waitForExecutionDoneAfter(() =>
        editor.replaceCodeByTyping('', code)
      )
      await expect
        .poll(() =>
          scene.streamWrapper.evaluate((element) => {
            const view = element.playwrightModeling
            if (!view) return
            const { running, stale, error, successfulSources } =
              view.viewExecution.state.value
            if (running || stale || error || !successfulSources) return
            const { src, files } = successfulSources
            if (src !== view.executor.editor.src.value) return
            return {
              editor: view.executor.editor.contents.value,
              executed: new TextDecoder().decode(files.get(src)),
            }
          })
        )
        .toEqual({ editor: code, executed: code })

      let apiReconnect = false
      const recordReconnect = (request: Request) => {
        if (!request.url().endsWith('/user/client-errors')) return
        try {
          if (request.frame() !== page.mainFrame()) return
          const { code, stack } = request.postDataJSON()
          if (code !== 'engine_teardown') return
          const { initiatedBy, reconnectRequested } = JSON.parse(stack)
          if (initiatedBy === 'api' && reconnectRequested === true) {
            apiReconnect = true
          }
        } catch {
          // Missing or malformed reports must not change the test result.
        }
      }
      page.on('request', recordReconnect)
      try {
        await toolbar.editSketch()
      } catch (error) {
        if (apiReconnect) {
          test.info().annotations.push({
            type: 'engine-api-reconnect',
            description:
              'The API requested an Engine reconnect during sketch entry.',
          })
        }
        throw error
      } finally {
        page.off('request', recordReconnect)
      }
      await toolbar.exitSketch()
      await editor.expectEditor.toContain('sketch001 = sketch(on = XY)')
    }
  )

  test('starts and re-edits a sketch on a chamfer face', async ({
    page,
    homePage,
    scene,
    cmdBar,
    editor,
    toolbar,
  }) => {
    const code = `@settings(defaultLengthUnit = mm)

sketch001 = sketch(on = XY) {
  bottom = line(start = [0, 0], end = [30, 0])
  right = line(start = [30, 0], end = [30, 20])
  top = line(start = [30, 20], end = [0, 20])
  left = line(start = [0, 20], end = [0, 0])
}
region001 = region(point = [15, 10], sketch = sketch001)
body001 = extrude(region001, length = 12, tagEnd = $endCap)
chamfer001 = chamfer(
  body001,
  edges = [{ sideFaces = [region001.tags.bottom, endCap] }],
  length = 3,
)
hide(sketch001)`

    await page.setBodyDimensions({ width: 1200, height: 800 })
    await homePage.goToModelingScene()
    await scene.waitForExecutionDoneAfter(() => editor.replaceCode('', code))
    await editor.closePane()
    await scene.moveCameraTo(
      { x: 39.68, y: -7.24, z: 19.4 },
      { x: 15, y: 10, z: 6 }
    )

    await toolbar.startSketchPlaneSelection()
    await expect(
      page.getByText('Select a plane or face to start sketching.')
    ).toBeVisible()
    await toolbar.openFeatureTreePane()
    await toolbar.getDefaultPlaneVisibilityButton('XZ').locator('..').hover()
    await toolbar.getDefaultPlaneVisibilityButton('XZ').click()
    await expect(
      toolbar
        .getDefaultPlaneVisibilityButton('XZ')
        .locator('[aria-label="eye crossed out"]')
    ).toBeVisible()
    const [clickChamferFace] = scene.makeMouseHelpers(0.3456, 0.4701, {
      format: 'ratio',
    })
    await clickChamferFace()

    await expect(toolbar.exitSketchBtn).toBeEnabled()
    await editor.expectEditor.toContain('tag = $')
    await editor.expectEditor.toContain(
      'sketch002 = sketch(on = faceOf(chamfer001, face = chamferFace01))'
    )
    await page.getByTestId('point').click()
    const [placePoint] = scene.makeMouseHelpers(0.7, 0.6, { format: 'ratio' })
    await placePoint()
    await editor.expectEditor.toContain('point(at =')
    await toolbar.exitSketch()
    await toolbar.editSketch(1)
  })
})

import type { Locator, Page } from '@playwright/test'
import type {
  LocalRenderer,
  ProjectedEntity,
} from '@src/clientSideScene/localRenderer/LocalRenderer'
import { isArray, uuidv4 } from '@src/lib/utils'
import {
  closeDebugPanel,
  openAndClearDebugPanel,
  sendCustomCmd,
} from '@e2e/playwright/lib/debugSupport'
import { closeOnboardingModalIfPresent } from '@e2e/playwright/lib/appSetup'
import {
  doAndWaitForImageDiff,
  getPixelRGBs,
} from '@e2e/playwright/lib/imageAssertions'
import { sendSceneCommand } from '@e2e/playwright/lib/sceneSupport'
import { expect } from '@playwright/test'
import { convertPagePositionToStream } from '@e2e/playwright/lib/imageAssertions'
import { waitForPageLoad } from '@e2e/playwright/lib/sceneSupport'
import type { Protocol } from 'playwright-core/types/protocol'
import { PNG } from 'pngjs'

type EntityQueryKind = ProjectedEntity['kind'] | 'face'

type MouseParams = {
  pixelDiff?: number
  shouldDbClick?: boolean
  shouldRightClick?: boolean
  delay?: number
}
type ProjectionOptions = Parameters<LocalRenderer['getProjectedEntities']>[0]
type MouseDragToParams = MouseParams & {
  fromPoint: { x: number; y: number }
}
type MouseDragFromParams = MouseParams & {
  toPoint: { x: number; y: number }
}

type SceneSerialised = {
  camera: {
    position: [number, number, number]
    target: [number, number, number]
  }
}

type ClickHandler = (clickParams?: MouseParams) => Promise<undefined | boolean>
type MoveHandler = (moveParams?: MouseParams) => Promise<undefined | boolean>
type DblClickHandler = (
  clickParams?: MouseParams
) => Promise<undefined | boolean>
type DragToHandler = (
  dragParams: MouseDragToParams
) => Promise<undefined | boolean>
type DragFromHandler = (
  dragParams: MouseDragFromParams
) => Promise<undefined | boolean>

async function markClickDebugPoint(
  page: Page,
  point: { x: number; y: number },
  { label, enablePause }: { label?: string; enablePause?: boolean } = {}
) {
  await page.evaluate(
    ({ point, label }) => {
      const markerId = 'playwright-click-debug-marker'
      const existing = document.getElementById(markerId)
      if (existing) existing.remove()

      const marker = document.createElement('div')
      marker.id = markerId
      marker.style.position = 'fixed'
      marker.style.left = `${point.x}px`
      marker.style.top = `${point.y}px`
      marker.style.width = '16px'
      marker.style.height = '16px'
      marker.style.transform = 'translate(-50%, -50%)'
      marker.style.border = '2px solid red'
      marker.style.borderRadius = '9999px'
      marker.style.background = 'rgba(255, 0, 0, 0.25)'
      marker.style.boxShadow = '0 0 0 9999px rgba(0, 0, 0, 0.01)'
      marker.style.pointerEvents = 'none'
      marker.style.zIndex = '2147483647'

      const horizontal = document.createElement('div')
      horizontal.style.position = 'absolute'
      horizontal.style.left = '-8px'
      horizontal.style.top = '50%'
      horizontal.style.width = '32px'
      horizontal.style.height = '2px'
      horizontal.style.background = 'red'
      horizontal.style.transform = 'translateY(-50%)'

      const vertical = document.createElement('div')
      vertical.style.position = 'absolute'
      vertical.style.left = '50%'
      vertical.style.top = '-8px'
      vertical.style.width = '2px'
      vertical.style.height = '32px'
      vertical.style.background = 'red'
      vertical.style.transform = 'translateX(-50%)'

      marker.append(horizontal, vertical)

      if (label) {
        const markerLabel = document.createElement('div')
        markerLabel.textContent = label
        markerLabel.style.position = 'absolute'
        markerLabel.style.left = '20px'
        markerLabel.style.top = '-4px'
        markerLabel.style.padding = '2px 4px'
        markerLabel.style.background = 'red'
        markerLabel.style.color = 'white'
        markerLabel.style.font = '12px sans-serif'
        markerLabel.style.whiteSpace = 'nowrap'
        marker.append(markerLabel)
      }

      document.body.append(marker)
    },
    { point, label }
  )
  if (enablePause) {
    await page.pause()
  }
}

export class SceneFixture {
  public page: Page
  public streamWrapper!: Locator
  public networkToggleConnected!: Locator
  public engineConnectionsSpinner!: Locator
  public startEditSketchBtn!: Locator
  public appHeader!: Locator

  constructor(
    page: Page,
    private readonly expectedLocalRenderer?: boolean
  ) {
    this.page = page
    this.streamWrapper = page.getByTestId('stream')
    this.networkToggleConnected = page
      .getByTestId(/^network-toggle-/)
      .filter({ hasText: /Network health \((Strong|Ok)\)/ })
    this.engineConnectionsSpinner = page.getByTestId(`loading-engine`)
    this.startEditSketchBtn = page
      .getByRole('button', { name: 'Start Sketch' })
      .or(page.getByRole('button', { name: 'Edit Sketch' }))
    this.appHeader = this.page.getByTestId('app-header')
  }
  /** Read current CSS viewport coordinates; refresh after camera or model changes. */
  getProjectedEntities = async (options?: ProjectionOptions) =>
    this.streamWrapper.evaluate(async (element, options) => {
      const view = element.playwrightScene!.sceneInfra!.localRenderer
      if (!view)
        throw new Error('Projected entities require the local renderer')
      return view.getProjectedEntities(options)
    }, options)

  /**
   * Both modes share the same mouse actions; only the selection point differs.
   * Keep the legacy stream coordinate beside its equivalent local entity index
   * so the stream branch can be removed when streaming is retired.
   */
  makeSelectionHelpers = async ({
    kind,
    index,
    id,
    stream,
    timeout,
    visible,
  }: {
    kind: EntityQueryKind
    index?: number
    id?: string
    stream: { x: number; y: number; format: 'pixels' | 'ratio'; steps?: number }
    timeout?: number
    visible?: boolean
  }) => {
    if (await this.usesLocalRenderer()) {
      const target = id ?? index
      if (target === undefined) {
        throw new Error('A local entity ID or index is required')
      }
      return this.findEntity(kind, target, { timeout, visible })
    }
    return this.makeMouseHelpers(stream.x, stream.y, {
      format: stream.format,
      steps: stream.steps,
    })
  }

  private usesLocalRenderer = async () =>
    this.expectedLocalRenderer ??
    this.streamWrapper.evaluate(
      (element) => element.playwrightScene!.machineInput!.manager.geometryOnly
    )

  /** Index is zero-based within entities filtered by kind and visibility. */
  findEntity = async (
    kind: EntityQueryKind,
    indexOrId: number | string,
    {
      timeout = 30_000,
      visible = true,
    }: { timeout?: number; visible?: boolean } = {}
  ) => {
    if (
      typeof indexOrId === 'number' &&
      (!Number.isInteger(indexOrId) || indexOrId < 0)
    ) {
      throw new Error('Entity index must be a non-negative integer')
    }
    const lookup = async () => {
      const entities = await this.getProjectedEntities({
        kind,
        visible,
        ...(typeof indexOrId === 'number'
          ? { limit: indexOrId + 1 }
          : { id: indexOrId, limit: 1 }),
      })
      return entities[typeof indexOrId === 'number' ? indexOrId : 0]
    }
    // Pane resizing and camera updates can settle after the UI action completes.
    let entity: Awaited<ReturnType<typeof lookup>> | undefined
    await expect
      .poll(
        async () => {
          const next = await lookup()
          const stable =
            next !== undefined &&
            entity?.id === next.id &&
            entity.x === next.x &&
            entity.y === next.y
          entity = next
          return stable
        },
        { timeout }
      )
      .toBe(true)
    if (!entity) {
      throw new Error(
        `Missing projected ${kind} at ${typeof indexOrId === 'number' ? `index ${indexOrId}` : `ID ${indexOrId}`} (visible: ${visible})`
      )
    }
    const bounds = await this.streamWrapper.boundingBox()
    if (!bounds || bounds.width <= 0 || bounds.height <= 0) {
      throw new Error('No stream to click')
    }
    // Projected coordinates are viewport pixels; mouse helpers use stream ratios.
    return this.makeMouseHelpers(
      (entity.x - bounds.x) / bounds.width,
      (entity.y - bounds.y) / bounds.height,
      { format: 'ratio' }
    )
  }

  private _serialiseScene = async (): Promise<SceneSerialised> => {
    const camera = await this.getCameraInfo()

    return {
      camera,
    }
  }

  expectState = async (expected: SceneSerialised) => {
    return expect
      .poll(async () => await this._serialiseScene(), {
        intervals: [1_000, 2_000, 10_000],
        timeout: 60000,
      })
      .toEqual(expected)
  }

  /**
   * We've written a lot of tests using hard-coded pixel coordinates.
   * This function translates those to stream-relative ones,
   * or can be used to get stream coordinates by ratio.
   * (When debugging manually, you can log the ratios yourself via devtools
   * using this same math, run `enableMousePositionLogs()` in the console.)
   */
  convertPagePositionToStream = async (
    x: number,
    y: number,
    format: 'pixels' | 'ratio' | undefined = 'pixels',
    relativeToStream = false
  ) => {
    const viewportSize = this.page.viewportSize()
    const streamBoundingBox = await this.streamWrapper.boundingBox()
    if (viewportSize === null) {
      throw Error('No viewport')
    }
    if (streamBoundingBox === null) {
      throw Error('No stream to click')
    }

    const resolvedX =
      (x / (format === 'pixels' ? viewportSize.width : 1)) *
        streamBoundingBox.width +
      (relativeToStream ? 0 : streamBoundingBox.x)
    const resolvedY =
      (y / (format === 'pixels' ? viewportSize.height : 1)) *
        streamBoundingBox.height +
      (relativeToStream ? 0 : streamBoundingBox.y)

    const resolvedPoint = {
      x: Math.round(resolvedX),
      y: Math.round(resolvedY),
    }

    return resolvedPoint
  }

  makeMouseHelpers = (
    x: number,
    y: number,
    {
      steps,
      format,
      debugLabel,
      enablePause,
    }: {
      steps?: number
      format?: 'pixels' | 'ratio'
      debugLabel?: string
      enablePause?: boolean
    } = {
      steps: 20,
      format: 'pixels',
    }
  ): [ClickHandler, MoveHandler, DblClickHandler] =>
    [
      async (clickParams?: MouseParams) => {
        const resolvedPoint = await this.convertPagePositionToStream(
          x,
          y,
          format
        )
        if (debugLabel) {
          await markClickDebugPoint(this.page, resolvedPoint, {
            label: debugLabel,
            enablePause,
          })
        }
        if (clickParams?.pixelDiff) {
          return doAndWaitForImageDiff(
            this.page,
            () =>
              clickParams?.shouldDbClick
                ? this.page.mouse.dblclick(resolvedPoint.x, resolvedPoint.y, {
                    delay: clickParams?.delay || 0,
                  })
                : clickParams?.shouldRightClick
                  ? this.page.mouse.click(resolvedPoint.x, resolvedPoint.y, {
                      button: 'right',
                      delay: clickParams?.delay || 0,
                    })
                  : this.page.mouse.click(resolvedPoint.x, resolvedPoint.y, {
                      delay: clickParams?.delay || 0,
                    }),
            clickParams.pixelDiff
          )
        }
        if (clickParams?.shouldDbClick) {
          await this.page.mouse.dblclick(resolvedPoint.x, resolvedPoint.y, {
            delay: clickParams?.delay || 0,
          })
        } else if (clickParams?.shouldRightClick) {
          await this.page.mouse.click(resolvedPoint.x, resolvedPoint.y, {
            button: 'right',
            delay: clickParams?.delay || 0,
          })
        } else {
          await this.page.mouse.click(resolvedPoint.x, resolvedPoint.y, {
            delay: clickParams?.delay || 0,
          })
        }
      },
      async (moveParams?: MouseParams) => {
        const resolvedPoint = await this.convertPagePositionToStream(
          x,
          y,
          format
        )
        if (debugLabel) {
          await markClickDebugPoint(this.page, resolvedPoint, {
            label: debugLabel,
            enablePause,
          })
        }
        if (moveParams?.pixelDiff) {
          return doAndWaitForImageDiff(
            this.page,
            () =>
              this.page.mouse.move(resolvedPoint.x, resolvedPoint.y, { steps }),
            moveParams.pixelDiff
          )
        }
        await this.page.mouse.move(resolvedPoint.x, resolvedPoint.y, { steps })
      },
      async (clickParams?: MouseParams) => {
        const resolvedPoint = await this.convertPagePositionToStream(
          x,
          y,
          format
        )
        if (debugLabel) {
          await markClickDebugPoint(this.page, resolvedPoint, {
            label: debugLabel,
            enablePause,
          })
        }
        if (clickParams?.pixelDiff) {
          return doAndWaitForImageDiff(
            this.page,
            () => this.page.mouse.dblclick(resolvedPoint.x, resolvedPoint.y),
            clickParams.pixelDiff
          )
        }
        await this.page.mouse.dblclick(resolvedPoint.x, resolvedPoint.y)
      },
    ] as const
  makeDragHelpers = (
    x: number,
    y: number,
    {
      steps,
      format,
      debug,
    }: Partial<{
      steps: number
      format: 'pixels' | 'ratio'
      debug: boolean
    }> = {
      steps: 20,
      format: 'pixels',
    }
  ): [DragToHandler, DragFromHandler] =>
    [
      async (dragToParams: MouseDragToParams) => {
        const resolvedToPoint = await this.convertPagePositionToStream(
          x,
          y,
          format,
          true
        )
        const resolvedFromPoint = await this.convertPagePositionToStream(
          dragToParams.fromPoint.x,
          dragToParams.fromPoint.y,
          format,
          true
        )
        if (debug) {
          console.log({
            x,
            y,
            dragToParams,
            resolvedToPoint,
            resolvedFromPoint,
          })
        }
        if (dragToParams?.pixelDiff) {
          return doAndWaitForImageDiff(
            this.page,
            () =>
              this.streamWrapper.dragTo(this.streamWrapper, {
                sourcePosition: resolvedFromPoint,
                targetPosition: resolvedToPoint,
              }),
            dragToParams.pixelDiff
          )
        }
        await this.streamWrapper.dragTo(this.streamWrapper, {
          sourcePosition: resolvedFromPoint,
          targetPosition: resolvedToPoint,
        })
      },
      async (dragFromParams: MouseDragFromParams) => {
        const resolvedFromPoint = await this.convertPagePositionToStream(
          x,
          y,
          format,
          true
        )
        const resolvedToPoint = await this.convertPagePositionToStream(
          dragFromParams.toPoint.x,
          dragFromParams.toPoint.y,
          format,
          true
        )
        if (debug) {
          console.log({
            x,
            y,
            dragFromParams,
            resolvedToPoint,
            resolvedFromPoint,
          })
        }
        if (dragFromParams?.pixelDiff) {
          return doAndWaitForImageDiff(
            this.page,
            () =>
              this.streamWrapper.dragTo(this.streamWrapper, {
                sourcePosition: resolvedFromPoint,
                targetPosition: resolvedToPoint,
              }),
            dragFromParams.pixelDiff
          )
        }
        await this.streamWrapper.dragTo(this.streamWrapper, {
          sourcePosition: resolvedFromPoint,
          targetPosition: resolvedToPoint,
        })
      },
    ] as const

  /** Likely no where, there's a chance it will click something in the scene, depending what you have in the scene.
   *
   * Uses a stream-relative point so it stays away from the toolbar across viewport sizes. */
  clickNoWhere = async () => {
    const point = await this.convertPagePositionToStream(
      998 / 1000,
      60 / 500,
      'ratio'
    )
    return this.page.mouse.click(point.x, point.y)
  }
  /** Likely no where, there's a chance it will click something in the scene, depending what you have in the scene.
   */
  moveNoWhere = async (steps?: number) => {
    const point = await this.convertPagePositionToStream(
      998 / 1000,
      60 / 500,
      'ratio'
    )
    return this.page.mouse.move(point.x, point.y, { steps })
  }

  /** Select the X-axis, the blue horizontal line. Must be in sketch mode. */
  clickXAxis = async () => {
    const pointOnXAxis = await this.convertPagePositionToStream(
      0.9,
      0.5,
      'ratio'
    )
    await this.page.mouse.click(pointOnXAxis.x, pointOnXAxis.y)
  }

  /** Select the Y-axis, the red vertical line. Must be in sketch mode. */
  clickYAxis = async () => {
    const pointOnYAxis = await this.convertPagePositionToStream(
      0.5,
      0.7,
      'ratio'
    )
    await this.page.mouse.click(pointOnYAxis.x, pointOnYAxis.y)
  }

  /** Camera poses use the shared camera's engine-world coordinates (millimeters). */
  moveCameraTo = async (
    pos: { x: number; y: number; z: number },
    target: { x: number; y: number; z: number } = { x: 0, y: 0, z: 0 },
    { waitForImageChange = true }: { waitForImageChange?: boolean } = {}
  ) => {
    // Streaming still owns its camera on the engine and needs the rendered
    // frame to arrive. Local rendering updates the frontend camera directly.
    if (!(await this.usesLocalRenderer())) {
      const moveCamera = () =>
        sendSceneCommand(this.page, {
          type: 'modeling_cmd_req',
          cmd_id: uuidv4(),
          cmd: {
            type: 'default_camera_look_at',
            vantage: pos,
            center: target,
            up: { x: 0, y: 0, z: 1 },
          },
        })
      if (waitForImageChange) {
        await doAndWaitForImageDiff(this.page, moveCamera, 300)
      } else {
        await moveCamera()
      }
      // Plane picking also uses the frontend camera in stream mode. Read back
      // the engine pose so picking and front/back orientation match the image.
      await sendSceneCommand(this.page, {
        type: 'modeling_cmd_req',
        cmd_id: uuidv4(),
        cmd: { type: 'default_camera_get_settings' },
      })
      return
    }
    // Initial model loading fits the local camera; let it finish before
    // applying an explicit pose so that fit cannot overwrite the test's view.
    await expect(
      this.page.getByTestId('local-renderer-loading')
    ).not.toBeVisible({
      timeout: 30_000,
    })
    await this.streamWrapper.evaluate(
      (element, { pos, target }) => {
        const controls = element.playwrightScene!.sceneInfra!.camControls
        const camera = controls.camera
        camera.position.set(pos.x, pos.y, pos.z)
        controls.target.set(target.x, target.y, target.z)
        camera.up.set(0, 0, 1)
        camera.lookAt(controls.target)
        // Preserve the framing implied by the legacy vantage/center distance.
        if ('top' in camera) {
          const distance = camera.position.distanceTo(controls.target)
          const fov = controls.perspectiveFovBeforeOrtho
          const halfHeight = distance * Math.tan((fov * Math.PI) / 360)
          camera.zoom = (camera.top - camera.bottom) / (2 * halfHeight)
        }
        camera.updateProjectionMatrix()
        camera.updateMatrixWorld(true)
        // Recomputes clip planes for the new distance and notifies listeners.
        controls.onCameraChange()
      },
      { pos, target }
    )
  }

  /** Read the active renderer camera, using the debug panel
   *  precision of two decimal places in both modes.
   */
  async getCameraInfo() {
    if (await this.usesLocalRenderer()) {
      return this.streamWrapper.evaluate(async (element) => {
        // Drag/scroll deltas are applied by the camera's next animation frame.
        await new Promise<void>((resolve) =>
          requestAnimationFrame(() => resolve())
        )
        const { position, target } =
          element.playwrightScene!.sceneInfra!.camControls.reactCameraProperties
        return { position, target }
      })
    }
    await openAndClearDebugPanel(this.page)
    await sendCustomCmd(this.page, {
      type: 'modeling_cmd_req',
      cmd_id: uuidv4(),
      cmd: {
        type: 'default_camera_get_settings',
      },
    })
    await this.page
      .locator(`[data-receive-command-type="default_camera_get_settings"]`)
      .first()
      .waitFor()
    const position = await Promise.all([
      this.page.getByTestId('cam-x-position').inputValue().then(Number),
      this.page.getByTestId('cam-y-position').inputValue().then(Number),
      this.page.getByTestId('cam-z-position').inputValue().then(Number),
    ])
    const target = await Promise.all([
      this.page.getByTestId('cam-x-target').inputValue().then(Number),
      this.page.getByTestId('cam-y-target').inputValue().then(Number),
      this.page.getByTestId('cam-z-target').inputValue().then(Number),
    ])
    await closeDebugPanel(this.page)
    return {
      position,
      target,
    }
  }

  waitForCameraDrag = async (phase: 'start' | 'end') => {
    if (await this.usesLocalRenderer()) {
      await expect
        .poll(() =>
          this.streamWrapper.evaluate(
            (element) =>
              element.playwrightScene!.sceneInfra!.camControls.isDragging
          )
        )
        .toBe(phase === 'start')
      return
    }
    await expect
      .poll(() =>
        this.streamWrapper.evaluate(
          (element, type) =>
            element.playwrightScene?.machineInput?.manager.commandLogs.some(
              (log) => log.type === 'receive-reliable' && log.cmd_type === type
            ),
          'camera_drag_' + phase
        )
      )
      .toBe(true)
  }

  connectionEstablished = async () => {
    const timeout = 30_000
    await Promise.all([
      expect(this.streamWrapper).toHaveAttribute(
        'data-connection-state',
        'ready',
        { timeout }
      ),
      expect(this.engineConnectionsSpinner).not.toBeVisible({ timeout }),
    ])
  }

  settled = async ({
    expectError = false,
  }: Partial<{ expectError: boolean }> = {}) => {
    await closeOnboardingModalIfPresent(this.page)

    await this.connectionEstablished()

    if (expectError) {
      // A failed first execution can leave the scene without a sketch toolbar.
      await expect
        .poll(
          () =>
            this.streamWrapper.evaluate((element) =>
              element.playwrightScene?.runtime.failed.peek()
            ),
          { timeout: 15_000 }
        )
        .toBe(true)
    } else {
      await expect(this.startEditSketchBtn).toBeVisible({ timeout: 15_000 })
      await expect(this.startEditSketchBtn).not.toBeDisabled({
        timeout: 15_000,
      })
    }
    // Renderer-tagged suites must exercise different renderers, even if the
    // rollout default changes or a setting fails to apply. Once the scene is
    // loaded, verify both the mounted frontend renderer and the engine's
    // geometry-only mode; otherwise both suites could pass using one renderer.
    if (this.expectedLocalRenderer !== undefined) {
      await expect
        .poll(() =>
          this.streamWrapper.evaluate(
            (element) =>
              element.playwrightScene!.sceneInfra!.localRenderer !== null
          )
        )
        .toBe(this.expectedLocalRenderer)
      await expect
        .poll(() =>
          this.streamWrapper.evaluate(
            (element) =>
              element.playwrightScene!.machineInput!.manager.geometryOnly
          )
        )
        .toBe(this.expectedLocalRenderer)
    }
    await this.waitForLocalModelSettled()
  }

  /**
   * Waits until the local renderer has loaded the last execution's model and
   * its faces can be picked. Without the local renderer, there's nothing to
   * wait for.
   */
  private waitForLocalModelSettled = async () => {
    await expect
      .poll(
        () =>
          this.streamWrapper.evaluate(
            (element) =>
              !!element.playwrightScene?.sceneInfra &&
              (element.playwrightScene.sceneInfra.localRenderer
                ?.isModelSettled ??
                true)
          ),
        { timeout: 30_000 }
      )
      .toBe(true)
  }

  /** Wait for a non-empty model to finish execution and initial camera fitting. */
  waitForModelReady = async () => {
    await this.settled()
    await expect
      .poll(
        () =>
          this.streamWrapper.evaluate((element) => {
            const runtime = element.playwrightScene?.runtime
            return (
              !!runtime &&
              !runtime.executing.value &&
              runtime.state.value.artifactGraph.size > 0
            )
          }),
        { timeout: 30_000 }
      )
      .toBe(true)
    if (await this.usesLocalRenderer()) {
      await expect(this.page.getByTestId('local-renderer-loading')).toBeHidden({
        timeout: 30_000,
      })
    }
    await this.waitForLocalModelSettled()
  }

  waitForExecutionDoneAfter = async (
    action: () => Promise<unknown>,
    { timeout = 30_000 }: { timeout?: number } = {}
  ) => {
    const before = await this.streamWrapper.evaluateHandle((element) => {
      const runtime = element.playwrightScene!.runtime
      return { runtime, revision: runtime.executionRevision.value }
    })
    try {
      await action()
      await expect
        .poll(
          () =>
            this.streamWrapper.evaluate((element, previous) => {
              const runtime = element.playwrightScene?.runtime
              return (
                !!runtime &&
                !runtime.executing.value &&
                runtime.executionRevision.value >
                  (runtime === previous.runtime ? previous.revision : 0)
              )
            }, before),
          { timeout }
        )
        .toBe(true)
    } finally {
      await before.dispose()
    }
    await this.waitForLocalModelSettled()
  }

  expectPixelColor = async (
    colour: [number, number, number] | [number, number, number][],
    coords: { x: number; y: number },
    diff: number,
    { format }: Partial<{ format?: 'pixels' | 'ratio' }> = {
      format: 'pixels',
    }
  ) => {
    const transformedCoords = await this.convertPagePositionToStream(
      coords.x,
      coords.y,
      format
    )
    await expectPixelColor(this.page, colour, transformedCoords, diff)
  }

  expectPixelColorNotToBe = async (
    colour: [number, number, number] | [number, number, number][],
    coords: { x: number; y: number },
    diff: number,
    { format }: Partial<{ format?: 'pixels' | 'ratio' }> = {
      format: 'pixels',
    }
  ) => {
    const transformedCoords = await this.convertPagePositionToStream(
      coords.x,
      coords.y,
      format
    )
    await expectPixelColorNotToBe(this.page, colour, transformedCoords, diff)
  }

  get gizmo() {
    return this.page.locator('[aria-label*=gizmo]')
  }

  async clickGizmoMenuItem(name: string) {
    await this.gizmo.hover()
    await this.gizmo.click({ button: 'right' })
    const buttonToTest = this.page.getByRole('button', {
      name: name,
    })
    await expect(buttonToTest).toBeVisible()
    await buttonToTest.click()
  }

  /**
   * Get the bounding box of an element by its locator string.
   * Returns a bounding box with x, y, width, and height, defaulting x and y to 0 if not found.
   */
  getBoundingBox = async (locator: string) => {
    const box = await this.page.locator(locator).boundingBox({ timeout: 5_000 })
    if (!box) {
      return { x: 0, y: 0, width: 0, height: 0 }
    }
    return { ...box, x: box.x || 0, y: box.y || 0 }
  }

  /**
   * Get the bounding box of an element by its locator string.
   * Throws an error if the element is not found or if width/height are undefined.
   * Returns a bounding box with guaranteed width and height (non-optional).
   */
  getBoundingBoxOrThrow = async (
    locator: string
  ): Promise<{
    x: number
    y: number
    width: number
    height: number
  }> => {
    const box = await this.getBoundingBox(locator)
    if (
      !box ||
      box.width === undefined ||
      box.height === undefined ||
      box.x === undefined ||
      box.y === undefined
    ) {
      throw new Error(
        `Could not find element with locator "${locator}" or element has no dimensions`
      )
    }
    // TypeScript now knows width and height are defined after the check above
    return {
      x: box.x,
      y: box.y,
      width: box.width,
      height: box.height,
    }
  }

  isNativeFileMenuCreated = async () => {
    await expect(this.page.getByTestId('native-file-menu')).toHaveAttribute(
      'data-native-file-menu',
      'true'
    )
  }

  waitForSketchButtonEnabled = () => waitForPageLoad(this.page)

  getGreatestPixDiff = async (
    coords: { x: number; y: number },
    expected: [number, number, number]
  ): Promise<number> => {
    const transformedCoords = await convertPagePositionToStream(
      coords.x,
      coords.y,
      this.page
    )
    const buffer = await this.page.screenshot({
      fullPage: true,
    })
    const screenshot = PNG.sync.read(buffer)
    const pixMultiplier: number = await this.page.evaluate(
      'window.devicePixelRatio'
    )
    const index =
      (screenshot.width * transformedCoords.y * pixMultiplier +
        transformedCoords.x * pixMultiplier) *
      4 // rbga is 4 channels
    const maxDiff = Math.max(
      Math.abs(screenshot.data[index] - expected[0]),
      Math.abs(screenshot.data[index + 1] - expected[1]),
      Math.abs(screenshot.data[index + 2] - expected[2])
    )
    if (maxDiff > 4) {
      console.log(
        `Expected: ${expected} Actual: [${screenshot.data[index]}, ${
          screenshot.data[index + 1]
        }, ${screenshot.data[index + 2]}]`
      )
    }
    return maxDiff
  }

  doAndWaitForImageDiff = (
    fn: () => Promise<unknown>,
    diffCount = 200,
    locator?: Locator
  ) => doAndWaitForImageDiff(locator || this.page, fn, diffCount)

  emulateNetworkConditions = async (
    networkOptions: Protocol.Network.emulateNetworkConditionsParameters
  ) => {
    return this.streamWrapper.evaluate((element, offline) => {
      const manager = element.playwrightScene!.machineInput!.manager
      if (offline) manager.offline()
      else manager.online()
    }, networkOptions.offline)
  }
}

function isColourArray(
  colour: [number, number, number] | [number, number, number][]
): colour is [number, number, number][] {
  return isArray(colour[0])
}

type PixelColorMatchMode = 'matches' | 'differs'

async function checkPixelColor(
  page: Page,
  colour: [number, number, number] | [number, number, number][],
  coords: { x: number; y: number },
  diff: number,
  mode: PixelColorMatchMode
) {
  let finalValue = colour
  const isMatchMode = mode === 'matches'
  const actionText = isMatchMode ? 'expecting' : 'not expecting'
  const functionName = isMatchMode
    ? 'ExpectPixelColor'
    : 'ExpectPixelColourNotToBe'

  await expect
    .poll(
      async () => {
        const pixel = (await getPixelRGBs(page)(coords, 1))[0]
        if (!pixel) return null
        finalValue = pixel

        let matches
        if (!isColourArray(colour)) {
          matches = pixel.every(
            (channel, index) => Math.abs(channel - colour[index]) < diff
          )
        } else {
          matches = colour.some((c) =>
            c.every((channel, index) => Math.abs(pixel[index] - channel) < diff)
          )
        }

        return isMatchMode ? matches : !matches
      },
      { timeout: 10_000 }
    )
    .toBeTruthy()
    .catch((cause) => {
      throw new Error(
        `${functionName}: point ${JSON.stringify(
          coords
        )} was ${actionText} ${colour} but got ${finalValue}`,
        { cause }
      )
    })
}

async function expectPixelColor(
  page: Page,
  colour: [number, number, number] | [number, number, number][],
  coords: { x: number; y: number },
  diff: number
) {
  await checkPixelColor(page, colour, coords, diff, 'matches')
}

async function expectPixelColorNotToBe(
  page: Page,
  colour: [number, number, number] | [number, number, number][],
  coords: { x: number; y: number },
  diff: number
) {
  await checkPixelColor(page, colour, coords, diff, 'differs')
}

import type { ConstraintEditor } from '@src/clientSideScene/submitConstraintEdit'
import type { ReactCameraProperties } from '@src/clientSideScene/CameraControls'
import { ConstraintBadgeTooltipOverlay } from '@src/clientSideScene/ConstraintBadgeTooltipOverlay'
import { EditingConstraintInputView } from '@src/clientSideScene/EditingConstraintInputView'
import { DEBUG_SHOW_BOTH_SCENES } from '@src/clientSideScene/sceneUtils'
import { CustomIcon } from '@src/components/CustomIcon'
import type { AppCommandSystem, AppSettingsSystem } from '@src/lib/app'
import type { CameraSystem } from '@src/lib/cameraControls'
import { selectCommand } from '@src/lib/commandUtils'
import type { ModelingResults } from '@src/lib/kcl/execution/results'
import type { InteractionInputs } from '@src/lib/kcl/modeling/inputs'
import { createCameraInputApplier } from '@src/lib/kcl/scene/applyPreferences'
import type { SceneInput } from '@src/lib/kcl/scene/controls'
import {
  observeViewportDensity,
  resizeSceneCanvas,
} from '@src/lib/kcl/scene/viewport'
import type { SketchHandle } from '@src/lib/kcl/sketch/session'
import { observeResize } from '@src/lib/observeResize'
import type { ToolbarConfig } from '@src/lib/toolbar'
import { getSketchSolveToolIconMap } from '@src/lib/toolbar'
import { reportRejection } from '@src/lib/trap'
import { toSync } from '@src/lib/utils'
import type { Selections } from '@src/machines/modelingSharedTypes'
import type { EquipTool } from '@src/machines/sketchSolve/sketchSolveImpl'
import { cleanupSketchSolveGroup } from '@src/machines/sketchSolve/sketchSolveImpl'
import { type CSSProperties, useEffect, useMemo, useRef, useState } from 'react'

type ClientSceneHost = Pick<InteractionInputs, 'rustContext'> &
  Pick<SceneInput, 'sceneInfra' | 'sceneEntitiesManager'> &
  Pick<ModelingResults, 'variablesSignal'> & {
    settings: AppSettingsSystem
    sketch?: Pick<SketchHandle, 'dimension' | 'hoveredConstraint'> &
      ConstraintEditor
    inSketchSolveMode: boolean
    tool: EquipTool | null
    otherSelections: Selections['otherSelections']
    toolbarConfig: ToolbarConfig
  }
function useShouldHideScene(
  sceneInfra: SceneInput['sceneInfra'],
  inSketchSolveMode: boolean
): { hideClient: boolean; hideServer: boolean } {
  const [isCamMoving, setIsCamMoving] = useState(false)

  useEffect(() => {
    sceneInfra.camControls.setIsCamMovingCallback((isMoving: boolean) => {
      setIsCamMoving(isMoving)
    })
  }, [sceneInfra.camControls])

  if (
    sceneInfra.localRenderer !== null ||
    DEBUG_SHOW_BOTH_SCENES ||
    !isCamMoving
  )
    return { hideClient: false, hideServer: false }
  const hideServer = inSketchSolveMode

  return { hideClient: !hideServer, hideServer }
}

export const ClientSideSceneView = ({
  host,
  cameraControls,
  enableTouchControls,
  sketchSolveDimming,
  container,
}: {
  host: ClientSceneHost
  cameraControls: CameraSystem
  enableTouchControls: boolean
  sketchSolveDimming?: number
  container?: HTMLElement
}) => {
  const { sketch, inSketchSolveMode, tool, otherSelections } = host
  const { sceneEntitiesManager, sceneInfra, settings } = host
  const cursor = inSketchSolveMode && tool !== null ? 'crosshair' : 'default'
  const { hideClient, hideServer } = useShouldHideScene(
    sceneInfra,
    inSketchSolveMode
  )

  const applyCameraInput = useMemo(
    () => createCameraInputApplier(sceneInfra.camControls),
    [sceneInfra.camControls]
  )
  useEffect(() => {
    applyCameraInput({ mouseControls: cameraControls, enableTouchControls })
  }, [applyCameraInput, cameraControls, enableTouchControls])
  useEffect(() => {
    sceneInfra.updateOtherSelectionColors(otherSelections)
  }, [otherSelections, sceneInfra])

  const containerRef = useRef<HTMLDivElement | null>(
    (container as HTMLDivElement | undefined) ?? null
  )
  useEffect(() => {
    const element = containerRef.current
    if (!element) {
      return
    }
    const canvas = sceneInfra.renderer.domElement
    if (canvas.parentElement !== element) element.appendChild(canvas)
    if (sceneInfra.labelRenderer.domElement.parentElement !== element)
      element.appendChild(sceneInfra.labelRenderer.domElement)

    const onMouseMove = toSync(sceneInfra.onMouseMove, reportRejection)
    const onMouseUp = toSync(sceneInfra.onMouseUp, reportRejection)
    element.addEventListener('mousemove', onMouseMove)
    element.addEventListener('mousedown', sceneInfra.onMouseDown)
    element.addEventListener('mouseup', onMouseUp)

    const resizeCanvas = () => resizeSceneCanvas(sceneInfra)
    const stopSize = observeResize([element], resizeCanvas)
    const stopDensity = observeViewportDensity(resizeCanvas)

    return () => {
      element.removeEventListener('mousemove', onMouseMove)
      element.removeEventListener('mousedown', sceneInfra.onMouseDown)
      element.removeEventListener('mouseup', onMouseUp)
      if (!container) {
        sceneEntitiesManager.tearDownSketch({ removeAxis: true })
        cleanupSketchSolveGroup(sceneInfra)
      }

      stopSize()
      stopDensity()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- TODO: blanket-ignored fix me!
  }, [])

  useEffect(() => {
    if (!container) return
    const previous = container.style.cursor
    container.style.cursor = cursor
    return () => {
      container.style.cursor = previous
    }
  }, [container, cursor])

  const shouldApplyStreamDimming =
    !hideClient && !hideServer && inSketchSolveMode
  const streamDimmingOpacity = hideServer
    ? 1
    : shouldApplyStreamDimming
      ? sketchSolveDimming
      : null

  const sceneStyle: CSSProperties & { '--tw-bg-opacity'?: number } = { cursor }
  if (streamDimmingOpacity !== null) {
    sceneStyle['--tw-bg-opacity'] = streamDimmingOpacity
  }

  return (
    <>
      {!container && (
        <div
          ref={containerRef}
          style={sceneStyle}
          data-testid="client-side-scene"
          className={`absolute inset-0 h-full w-full ${
            hideClient ? 'opacity-0' : 'opacity-100'
          } ${
            hideServer || shouldApplyStreamDimming
              ? 'bg-chalkboard-10 dark:bg-chalkboard-100'
              : ''
          }`}
        ></div>
      )}
      <ConstraintBadgeTooltipOverlay
        constraint={sketch?.hoveredConstraint}
        containerRef={containerRef}
      />
      <SketchSolveToolIconOverlay
        toolbarConfig={host.toolbarConfig}
        tool={inSketchSolveMode ? tool : null}
      />
      <EditingConstraintInputView
        sketch={sketch}
        sceneInfra={sceneInfra}
        rustContext={host.rustContext}
        variablesSignal={host.variablesSignal}
        settings={settings}
      />
    </>
  )
}

const SketchSolveToolIconOverlay = ({
  tool,
  toolbarConfig,
}: Pick<ClientSceneHost, 'tool' | 'toolbarConfig'>) => {
  const toolIconMap = useMemo(
    () => getSketchSolveToolIconMap(toolbarConfig),
    [toolbarConfig]
  )
  const [mousePosition, setMousePosition] = useState<{
    x: number
    y: number
  } | null>(null)

  // Only show overlay when in sketchSolveMode with a tool equipped
  const isToolEquipped = tool !== null
  const iconName = isToolEquipped ? (toolIconMap[tool] ?? null) : null

  useEffect(() => {
    if (!isToolEquipped) {
      setMousePosition(null)
      return
    }

    const handleMouseMove = (e: MouseEvent) => {
      setMousePosition({ x: e.clientX, y: e.clientY })
    }

    window.addEventListener('mousemove', handleMouseMove)
    return () => {
      window.removeEventListener('mousemove', handleMouseMove)
    }
  }, [isToolEquipped])

  if (!isToolEquipped || !iconName || !mousePosition) {
    return null
  }

  // Position icon below and to the right of cursor
  // Offset: 16px right, 16px down (typical cursor size is ~16px)
  const offsetX = 8
  const offsetY = 8

  return (
    <div
      className="fixed pointer-events-none z-[9999] w-5 h-5 left-0 top-0"
      style={{
        opacity: 0.2,
        transform: `translate(${mousePosition.x + offsetX}px, ${mousePosition.y + offsetY}px)`,
      }}
    >
      <CustomIcon name={iconName} className="w-6 h-6" />
    </div>
  )
}

export const CamDebugSettingsView = ({
  commands,
  sceneInfra,
}: {
  commands: AppCommandSystem
  sceneInfra: SceneInput['sceneInfra']
}) => {
  const [camSettings, setCamSettings] = useState<ReactCameraProperties>(
    sceneInfra.camControls.reactCameraProperties
  )
  const [fov, setFov] = useState(12)

  useEffect(() => {
    sceneInfra.camControls.setReactCameraPropertiesCallback(setCamSettings)
    return () =>
      sceneInfra.camControls.setReactCameraPropertiesCallback(() => {})
    // eslint-disable-next-line react-hooks/exhaustive-deps -- TODO: blanket-ignored fix me!
  }, [sceneInfra])
  useEffect(() => {
    if (camSettings.type === 'perspective' && camSettings.fov) {
      setFov(camSettings.fov)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- TODO: blanket-ignored fix me!
  }, [(camSettings as any)?.fov])

  return (
    <div>
      <h3>cam settings</h3>
      perspective cam
      <input
        type="checkbox"
        checked={camSettings.type === 'perspective'}
        onChange={() =>
          selectCommand(commands, {
            groupId: 'settings',
            name: 'modeling.cameraProjection',
          })
        }
      />
      <div>
        <button
          onClick={() => {
            sceneInfra.camControls.resetCameraPosition().catch(reportRejection)
          }}
        >
          Reset Camera Position
        </button>
      </div>
      {camSettings.type === 'perspective' && (
        <input
          type="range"
          min="4"
          max="90"
          step={0.5}
          value={fov}
          onChange={(e) => {
            setFov(parseFloat(e.target.value))

            sceneInfra.camControls
              .dollyZoom(parseFloat(e.target.value))
              .catch(reportRejection)
          }}
          className="w-full cursor-pointer pointer-events-auto"
        />
      )}
      {camSettings.type === 'perspective' && (
        <div>
          <span>fov</span>
          <input
            type="number"
            value={camSettings.fov}
            className="text-black w-16"
            onChange={(e) => {
              sceneInfra.camControls.setCam({
                ...camSettings,
                fov: parseFloat(e.target.value),
              })
            }}
          />
        </div>
      )}
      {camSettings.type === 'orthographic' && (
        <>
          <div>
            <span>fov</span>
            <input
              type="number"
              value={camSettings.zoom}
              className="text-black w-16"
              onChange={(e) => {
                sceneInfra.camControls.setCam({
                  ...camSettings,
                  zoom: parseFloat(e.target.value),
                })
              }}
            />
          </div>
        </>
      )}
      <div>
        Position
        <ul className="flex">
          <li>
            <span className="pl-2 pr-1">x:</span>
            <input
              type="number"
              step={5}
              data-testid="cam-x-position"
              value={camSettings.position[0]}
              className="text-black w-16"
              onChange={(e) => {
                sceneInfra.camControls.setCam({
                  ...camSettings,
                  position: [
                    parseFloat(e.target.value),
                    camSettings.position[1],
                    camSettings.position[2],
                  ],
                })
              }}
            />
          </li>
          <li>
            <span className="pl-2 pr-1">y:</span>
            <input
              type="number"
              step={5}
              data-testid="cam-y-position"
              value={camSettings.position[1]}
              className="text-black w-16"
              onChange={(e) => {
                sceneInfra.camControls.setCam({
                  ...camSettings,
                  position: [
                    camSettings.position[0],
                    parseFloat(e.target.value),
                    camSettings.position[2],
                  ],
                })
              }}
            />
          </li>
          <li>
            <span className="pl-2 pr-1">z:</span>
            <input
              type="number"
              step={5}
              data-testid="cam-z-position"
              value={camSettings.position[2]}
              className="text-black w-16"
              onChange={(e) => {
                sceneInfra.camControls.setCam({
                  ...camSettings,
                  position: [
                    camSettings.position[0],
                    camSettings.position[1],
                    parseFloat(e.target.value),
                  ],
                })
              }}
            />
          </li>
        </ul>
      </div>
      <div>
        target
        <ul className="flex">
          <li>
            <span className="pl-2 pr-1">x:</span>
            <input
              type="number"
              step={5}
              data-testid="cam-x-target"
              value={camSettings.target[0]}
              className="text-black w-16"
              onChange={(e) => {
                sceneInfra.camControls.setCam({
                  ...camSettings,
                  target: [
                    parseFloat(e.target.value),
                    camSettings.target[1],
                    camSettings.target[2],
                  ],
                })
              }}
            />
          </li>
          <li>
            <span className="pl-2 pr-1">y:</span>
            <input
              type="number"
              step={5}
              data-testid="cam-y-target"
              value={camSettings.target[1]}
              className="text-black w-16"
              onChange={(e) => {
                sceneInfra.camControls.setCam({
                  ...camSettings,
                  target: [
                    camSettings.target[0],
                    parseFloat(e.target.value),
                    camSettings.target[2],
                  ],
                })
              }}
            />
          </li>
          <li>
            <span className="pl-2 pr-1">z:</span>
            <input
              type="number"
              step={5}
              data-testid="cam-z-target"
              value={camSettings.target[2]}
              className="text-black w-16"
              onChange={(e) => {
                sceneInfra.camControls.setCam({
                  ...camSettings,
                  target: [
                    camSettings.target[0],
                    camSettings.target[1],
                    parseFloat(e.target.value),
                  ],
                })
              }}
            />
          </li>
        </ul>
      </div>
    </div>
  )
}

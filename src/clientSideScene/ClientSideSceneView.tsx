import { createContext, useContext } from 'react'
import type { KclManager } from '@src/lang/KclManager'
import type { AppCommandSystem, AppSettingsSystem } from '@src/lib/app'
import type { ToolbarConfig } from '@src/lib/toolbar'
import { selectCommand } from '@src/lib/commandUtils'
import { type CSSProperties, useEffect, useMemo, useRef, useState } from 'react'

import type { ReactCameraProperties } from '@src/clientSideScene/CameraControls'
import { ConstraintBadgeTooltipOverlay } from '@src/clientSideScene/ConstraintBadgeTooltipOverlay'
import { EditingConstraintInputView } from '@src/clientSideScene/EditingConstraintInputView'
import { DEBUG_SHOW_BOTH_SCENES } from '@src/clientSideScene/sceneUtils'
import { CustomIcon } from '@src/components/CustomIcon'
import { useModelingContext } from '@src/hooks/useModelingContext'
import { createCameraInputApplier } from '@src/lib/kcl/scene/applyPreferences'
import {
  observeViewportSize,
  observeViewportDensity,
  resizeSceneCanvas,
} from '@src/lib/kcl/scene/viewport'
import type { CameraSystem } from '@src/lib/cameraControls'
import { getSketchSolveToolIconMap } from '@src/lib/toolbar'
import { reportRejection } from '@src/lib/trap'
import { toSync } from '@src/lib/utils'
import { cleanupSketchSolveGroup } from '@src/machines/sketchSolve/sketchSolveImpl'

interface ClientSceneHost {
  kclManager: KclManager
  commands: AppCommandSystem
  settings: AppSettingsSystem
  toolbarConfig: ToolbarConfig
}
const ClientSceneContext = createContext<ClientSceneHost | null>(null)
function useSceneHost() {
  const host = useContext(ClientSceneContext)
  // This hook is only called by descendants of ClientSideSceneView's provider.
  // eslint-disable-next-line suggest-no-throw/suggest-no-throw
  if (!host) throw new Error('Client scene requires its owning modeling host')
  return host
}

function useShouldHideScene(): { hideClient: boolean; hideServer: boolean } {
  const [isCamMoving, setIsCamMoving] = useState(false)

  const { state } = useModelingContext()
  const {
    kclManager: { sceneInfra },
  } = useSceneHost()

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
  const hideServer = state.matches('sketchSolveMode')

  return { hideClient: !hideServer, hideServer }
}

const ClientSideSceneContent = ({
  cameraControls,
  enableTouchControls,
  sketchSolveDimming,
  container,
}: {
  cameraControls: CameraSystem
  enableTouchControls: boolean
  sketchSolveDimming?: number
  container?: HTMLElement
}) => {
  const { kclManager, settings } = useSceneHost()
  const { sceneEntitiesManager, sceneInfra, engineCommandManager } = kclManager
  const { state, send, context } = useModelingContext()
  const { hideClient, hideServer } = useShouldHideScene()

  const applyCameraInput = useMemo(
    () => createCameraInputApplier(sceneInfra.camControls),
    [sceneInfra.camControls]
  )
  useEffect(() => {
    applyCameraInput({ mouseControls: cameraControls, enableTouchControls })
  }, [applyCameraInput, cameraControls, enableTouchControls])
  useEffect(() => {
    sceneInfra.updateOtherSelectionColors(
      state?.context?.selectionRanges?.otherSelections || []
    )
  }, [state?.context?.selectionRanges?.otherSelections, sceneInfra])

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

    const onMouseMove = toSync(async (event: MouseEvent) => {
      if (!kclManager.isProjectEditingLocked())
        await sceneInfra.onMouseMove(event)
    }, reportRejection)
    const onMouseUp = toSync(async (event: MouseEvent) => {
      if (!kclManager.isProjectEditingLocked())
        await sceneInfra.onMouseUp(event)
    }, reportRejection)
    const onMouseDown = (event: MouseEvent) => {
      if (!kclManager.isProjectEditingLocked()) sceneInfra.onMouseDown(event)
    }
    element.addEventListener('mousemove', onMouseMove)
    element.addEventListener('mousedown', onMouseDown)
    element.addEventListener('mouseup', onMouseUp)

    const resizeCanvas = () => resizeSceneCanvas(sceneInfra)
    const stopSize = observeViewportSize(element, resizeCanvas)
    const stopDensity = observeViewportDensity(resizeCanvas)

    // An editor-owned scene already has a guarded input owner; the legacy route supplies its own sender here.
    if (!container) {
      sceneInfra.setSend(send)
      engineCommandManager.modelingSend = send
    }

    return () => {
      element.removeEventListener('mousemove', onMouseMove)
      element.removeEventListener('mousedown', onMouseDown)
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

  let cursor = 'default'
  if (
    state.matches('sketchSolveMode') &&
    context.sketchSolveToolName !== null
  ) {
    cursor = 'crosshair'
  }

  useEffect(() => {
    if (!container) return
    const previous = container.style.cursor
    container.style.cursor = cursor
    return () => {
      container.style.cursor = previous
    }
  }, [container, cursor])

  const inSketchSolveMode = state.matches('sketchSolveMode')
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
      <ConstraintBadgeTooltipOverlay containerRef={containerRef} />
      <SketchSolveToolIconOverlay />
      <EditingConstraintInputView kclManager={kclManager} settings={settings} />
    </>
  )
}

const SketchSolveToolIconOverlay = () => {
  const { state, context } = useModelingContext()
  const { toolbarConfig } = useSceneHost()
  const toolIconMap = useMemo(
    () => getSketchSolveToolIconMap(toolbarConfig),
    [toolbarConfig]
  )
  const [mousePosition, setMousePosition] = useState<{
    x: number
    y: number
  } | null>(null)

  // Only show overlay when in sketchSolveMode with a tool equipped
  const isToolEquipped =
    state.matches('sketchSolveMode') && context.sketchSolveToolName !== null
  const iconName = isToolEquipped
    ? (toolIconMap[context.sketchSolveToolName ?? ''] ?? null)
    : null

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
  sceneInfra: KclManager['sceneInfra']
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

export function ClientSideSceneView({
  host,
  ...props
}: Parameters<typeof ClientSideSceneContent>[0] & { host: ClientSceneHost }) {
  return (
    <ClientSceneContext.Provider value={host}>
      <ClientSideSceneContent {...props} />
    </ClientSceneContext.Provider>
  )
}

import { posix } from '@chainner/node-path'
import { useSignals } from '@preact/signals-react/runtime'
import {
  LocalRenderer,
  type LocalModelWarning,
  type LocalRendererFailure,
  type LocalRendererProps,
} from '@src/clientSideScene/localRenderer/LocalRenderer'
import type { LocalRendererHost } from '@src/clientSideScene/localRenderer/host'
import { ActionButton } from '@src/components/ActionButton'
import { Spinner } from '@src/components/Spinner'
import { SceneWarning } from '@src/lib/kcl/scene/SceneWarning'
import { PROJECT_THUMBNAIL_SIZE } from '@src/lib/screenshot'
import type { PlaneVisibilityMap } from '@src/machines/modelingSharedTypes'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'

// How often the pending command count is read, as the status bar's tooltip does.
const PENDING_COMMAND_POLL_MS = 100

/** Engine commands sent and not yet answered, as the status bar counts them. */
function getPendingCommandCount(host: LocalRendererHost) {
  return Object.keys(host.commands.pendingCommands).length
}

/** Render a captured scene host without consulting app singletons or modeling React context. */
export const LocalWebGPUSceneView = ({
  host,
  pickingEnabled,
  defaultPlaneVisibility,
  onSwitchToStreaming,
  onSwitchToStreamingForMesh = onSwitchToStreaming,
  executionWarning,
  ...props
}: LocalRendererProps & {
  host: LocalRendererHost
  pickingEnabled: boolean
  defaultPlaneVisibility: PlaneVisibilityMap
  onSwitchToStreaming?: () => void
  onSwitchToStreamingForMesh?: () => void
  executionWarning?: ReactNode
}) => {
  useSignals()
  const {
    theme,
    enableSSAO,
    viewportRendering,
    shouldHighlightEdges,
    fixedSizeGrid,
    backfaceColor,
  } = props
  const containerRef = useRef<HTMLDivElement>(null)
  const rendererRef = useRef<LocalRenderer | null>(null)
  const thumbnailFrame = useRef<number | undefined>(undefined)
  const latestPropsRef = useRef(props)
  const isExecuting = host.executing.value
  const [isAwaitingModel, setIsAwaitingModel] = useState(false)
  const [pendingCommandCount, setPendingCommandCount] = useState(0)
  const [failure, setFailure] = useState<LocalRendererFailure | null>(null)
  const [modelWarning, setModelWarning] = useState<LocalModelWarning>()
  const isLoadingModel = !failure && (isExecuting || isAwaitingModel)
  const currentGeneration = host.currentSceneGeneration()

  latestPropsRef.current = props

  useEffect(() => {
    if (isExecuting) {
      setIsAwaitingModel(true)
      setPendingCommandCount(getPendingCommandCount(host))
      const intervalId = window.setInterval(
        () => setPendingCommandCount(getPendingCommandCount(host)),
        PENDING_COMMAND_POLL_MS
      )
      return () => window.clearInterval(intervalId)
    }
  }, [isExecuting, host])

  const cancelThumbnail = useCallback(() => {
    if (thumbnailFrame.current !== undefined) {
      cancelAnimationFrame(thumbnailFrame.current)
      thumbnailFrame.current = undefined
    }
  }, [])

  const handleModelLoadSettled = useCallback(
    (isNewModel?: boolean) => {
      if (!host.executing.value) {
        setIsAwaitingModel(false)
      }
      cancelThumbnail()
      const renderer = rendererRef.current
      const captureThumbnail = host.captureThumbnail
      if (!isNewModel || !renderer || !captureThumbnail) return

      const generation = host.sceneGeneration.peek()
      // The renderer has queued its viewport frame. Give the browser a paint
      // before doing the synchronous thumbnail draw and readback.
      thumbnailFrame.current = requestAnimationFrame(() => {
        thumbnailFrame.current = requestAnimationFrame(() => {
          thumbnailFrame.current = undefined
          if (
            rendererRef.current !== renderer ||
            host.executing.peek() ||
            host.sceneGeneration.peek() !== generation ||
            host.captureThumbnail !== captureThumbnail
          )
            return
          renderer.readFrame(captureThumbnail, PROJECT_THUMBNAIL_SIZE)
        })
      })
    },
    [cancelThumbnail, host]
  )

  useEffect(() => {
    const container = containerRef.current
    if (!container) {
      return
    }

    const renderer = new LocalRenderer(container, host, {
      ...latestPropsRef.current,
      onModelLoadSettled: handleModelLoadSettled,
      onModelWarning: setModelWarning,
      onRendererFailed: setFailure,
    })
    rendererRef.current = renderer
    host.sceneInfra.localRenderer = renderer

    return () => {
      cancelThumbnail()
      if (rendererRef.current === renderer) {
        rendererRef.current = null
      }
      if (host.sceneInfra.localRenderer === renderer) {
        host.sceneInfra.localRenderer = null
      }
      renderer.dispose()
    }
  }, [cancelThumbnail, handleModelLoadSettled, host])

  useEffect(() => {
    rendererRef.current?.setTheme(theme)
  }, [theme])

  useEffect(() => {
    rendererRef.current?.setPickingEnabled(pickingEnabled)
  }, [pickingEnabled, host])

  useEffect(() => {
    rendererRef.current?.setDefaultPlaneVisibility(defaultPlaneVisibility)
  }, [defaultPlaneVisibility, host])

  useEffect(() => {
    rendererRef.current?.setEnableSSAO(enableSSAO)
  }, [enableSSAO])

  useEffect(() => {
    rendererRef.current?.setViewportRendering(viewportRendering)
  }, [viewportRendering])

  useEffect(() => {
    rendererRef.current?.setEdgeHighlighting(shouldHighlightEdges)
  }, [shouldHighlightEdges])

  useEffect(() => {
    rendererRef.current?.setFixedSizeGrid(fixedSizeGrid)
  }, [fixedSizeGrid])

  useEffect(() => {
    rendererRef.current?.setBackfaceColor(backfaceColor)
  }, [backfaceColor])

  return (
    <>
      <div
        ref={containerRef}
        className="pointer-events-none absolute inset-0 h-full w-full transition-opacity duration-200 opacity-0"
      />
      {!failure &&
        (executionWarning ??
          (!isLoadingModel &&
            modelWarning?.generation === currentGeneration && (
              <SceneWarning
                title={
                  modelWarning.meshPath
                    ? 'An imported mesh is missing from the scene'
                    : "Local rendering couldn't show the model"
                }
                details={modelWarning.details}
                action={
                  modelWarning.meshPath && onSwitchToStreamingForMesh
                    ? {
                        label: 'Switch to streaming',
                        onClick: onSwitchToStreamingForMesh,
                      }
                    : undefined
                }
              >
                {modelWarning.meshPath ? (
                  <>
                    <strong className="break-words">
                      {posix.basename(modelWarning.meshPath)}
                    </strong>{' '}
                    imported successfully. Try streaming to see it in the scene.
                  </>
                ) : (
                  'Try rendering the model again.'
                )}
              </SceneWarning>
            )))}
      {isLoadingModel && (
        <output
          data-testid="local-renderer-loading"
          className="pointer-events-none absolute bottom-4 left-1/2 z-40 -translate-x-1/2 rounded-full border border-chalkboard-30/80 bg-chalkboard-10/90 px-4 py-2.5 shadow-md backdrop-blur dark:border-chalkboard-70 dark:bg-chalkboard-90/90"
        >
          <div className="flex items-center gap-2.5 text-[15px] leading-[21px] text-chalkboard-70 dark:text-chalkboard-30">
            <Spinner className="h-[21px] w-[21px]" />
            <span>
              {isExecuting
                ? `Executing (${pendingCommandCount})`
                : 'Updating model…'}
            </span>
          </div>
        </output>
      )}
      {failure && (
        <div
          role="alert"
          data-testid="local-renderer-failure"
          className="absolute inset-0 z-40 flex items-center justify-center p-4"
        >
          <div className="flex max-w-md flex-col gap-3 rounded-md border b-4 bg-default p-4 text-default shadow-md">
            <h2 className="text-base font-semibold">
              {failure.kind === 'lost'
                ? 'Local rendering lost access to the GPU'
                : "Local rendering couldn't start on this device"}
            </h2>
            <p className="text-sm text-2">
              {onSwitchToStreaming
                ? 'Reload to try local rendering again, or switch to streaming.'
                : 'Reload to try local rendering again.'}
            </p>
            <details className="text-xs text-3">
              <summary className="cursor-pointer py-1">Details</summary>
              <p className="break-words font-mono">{failure.message}</p>
            </details>
            <div className="flex justify-end gap-2">
              <ActionButton
                Element="button"
                onClick={() => window.location.reload()}
                iconStart={{ icon: 'refresh', size: 'sm', className: 'p-1' }}
              >
                Reload
              </ActionButton>
              {onSwitchToStreaming && (
                <ActionButton Element="button" onClick={onSwitchToStreaming}>
                  Switch to streaming
                </ActionButton>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  )
}

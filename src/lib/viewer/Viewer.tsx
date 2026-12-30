import type { ReactNode, RefObject } from 'react'
import { useEffect, useRef } from 'react'
import type { PlaneVisibilityMap } from '@src/machines/modelingSharedTypes'
import type { ModelingSelectionActions } from '@src/lib/kcl/modeling/behavior'
import type { ViewerContext } from '@src/lib/viewer/registry/contract'
import { KclViewControls } from '@src/lib/kcl/modeling/KclViewControls'
import { useSignals } from '@preact/signals-react/runtime'
import { LocalWebGPUSceneView } from '@src/clientSideScene/localRenderer/LocalWebGPUSceneView'
import { KclConnectionStatus } from '@src/lib/kcl/modeling/KclConnectionStatus'

const hiddenPlanes = { xy: false, xz: false, yz: false }

/** Local and streamed scenes share viewport attachment, navigation and recovery.
 * Editing interactions are supplied by the owner of the presentation. */
export function Viewer({
  context,
  presentationLifetime,
  children,
  viewport: target,
  inspectionOnly = true,
  planes = hiddenPlanes,
  pickingEnabled,
  sketching = false,
  selectionActions,
  live = true,
  savedModelVisible = false,
  onModelPresented,
}: {
  context: ViewerContext
  presentationLifetime?: AbortSignal
  children?: ReactNode
  inspectionOnly?: boolean
  viewport?: RefObject<HTMLDivElement | null>
  planes?: PlaneVisibilityMap
  pickingEnabled?: boolean
  sketching?: boolean
  selectionActions?: ModelingSelectionActions
  live?: boolean
  savedModelVisible?: boolean
  onModelPresented?: () => void
}) {
  useSignals()
  const fallback = useRef<HTMLDivElement>(null)
  const viewport = target ?? fallback
  const container = useRef<HTMLDivElement>(null)
  const { session, attachScene, attachCameraViewport } = context
  const resource = session.resource.value
  const preferences = resource?.preferences.localRenderer.value
  const selection = resource?.selection
  useEffect(() => {
    if (live && container.current)
      return attachScene(container.current, presentationLifetime)
  }, [attachScene, live, presentationLifetime])
  useEffect(() => {
    if (live && viewport.current)
      return attachCameraViewport(
        viewport.current,
        () => session.resource.value
      )
  }, [attachCameraViewport, live, session, viewport])

  return (
    <div
      ref={viewport}
      data-testid="stream"
      data-modeling-viewport=""
      tabIndex={-1}
      data-connection-state={session.state.value.type}
      className="relative min-h-0 flex-1 overflow-hidden"
    >
      <div ref={container} className="absolute inset-0" />
      {live && resource?.localHost && preferences && (
        <LocalWebGPUSceneView
          host={resource.localHost}
          savedModelVisible={savedModelVisible}
          onModelPresented={onModelPresented}
          theme={preferences.theme}
          enableSSAO={preferences.enableSSAO}
          viewportRendering={preferences.viewportRendering}
          shouldHighlightEdges={preferences.highlightEdges}
          fixedSizeGrid={preferences.fixedSizeGrid}
          backfaceColor={preferences.backfaceColor}
          pickingEnabled={
            !savedModelVisible &&
            (pickingEnabled ?? selection?.pickingEnabled.value ?? false)
          }
          defaultPlaneVisibility={planes}
        />
      )}
      {children}
      {live && resource && !savedModelVisible && (
        <KclViewControls
          inspectionOnly={inspectionOnly}
          settings={context.settings}
          sketching={sketching}
          resource={resource}
          target={viewport}
          shortcuts={context.cameraShortcuts.value}
          selectionActions={selectionActions}
        />
      )}
      {live && (
        <KclConnectionStatus
          session={session}
          showingPreview={savedModelVisible}
        />
      )}
    </div>
  )
}

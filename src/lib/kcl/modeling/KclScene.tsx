import { isPlaywright } from '@src/lib/isPlaywright'
import { WorkspaceEditorContext } from '@src/lib/workspaces/WorkspaceEditorContext'
import type { EditorAreaGroup } from '@src/lib/editors/registry/contract'
import { ModelingStatusBar } from '@src/lib/kcl/modeling/ModelingStatusBar'
import type { ModelingViewRuntime as ModelingViewContext } from '@src/lib/kcl/registry/contract'
import { KclViewControls } from '@src/lib/kcl/modeling/KclViewControls'
import { useSignals } from '@preact/signals-react/runtime'
import { LocalWebGPUSceneView } from '@src/clientSideScene/localRenderer/LocalWebGPUSceneView'
import { KclConnectionStatus } from '@src/lib/kcl/modeling/KclConnectionStatus'
import { useContext, useEffect, useRef, Suspense } from 'react'

const hiddenPlanes = { xy: false, xz: false, yz: false }

/**
 * Renders one Modeling view using the session supplied by its mode context.
 */
export function KclScene({
  context,
  instance,
  presentationLifetime,
}: {
  context: ModelingViewContext
  instance?: EditorAreaGroup
  presentationLifetime?: AbortSignal
}) {
  useSignals()
  const viewport = useRef<HTMLDivElement>(null)
  const container = useRef<HTMLDivElement>(null)
  const { session, attachScene, attachCameraViewport } = context
  const resource = session.resource.value
  useEffect(() => {
    const element = viewport.current
    if (!element || !resource || !isPlaywright()) return
    // Keep automation scoped to the viewport, including across reconnects.
    Object.defineProperty(element, 'playwrightScene', {
      value: resource,
      configurable: true,
    })
    Object.defineProperty(element, 'playwrightModeling', {
      value: context,
      configurable: true,
    })
    return () => {
      Reflect.deleteProperty(element, 'playwrightModeling')
      Reflect.deleteProperty(element, 'playwrightScene')
    }
  }, [context, resource])
  const behavior = context.behavior.presentation.value
  const workspace = useContext(WorkspaceEditorContext)
  const BehaviorView = behavior?.Component
  const preferences = resource?.preferences.localRenderer.value
  const selection = resource?.selection
  useEffect(() => {
    if (container.current)
      return attachScene(container.current, presentationLifetime)
  }, [attachScene, presentationLifetime])
  useEffect(() => {
    if (viewport.current)
      return attachCameraViewport(
        viewport.current,
        () => session.resource.value
      )
  }, [attachCameraViewport, session])
  useEffect(() => {
    if (viewport.current && behavior)
      return behavior.attachCommands(viewport.current)
  }, [behavior])
  useEffect(() => {
    if (workspace && workspace === instance)
      return behavior?.offerCommandsInPalette?.()
  }, [behavior, workspace, instance])
  return (
    <div className="flex h-full min-h-0 w-full flex-col">
      <div
        ref={viewport}
        data-testid="stream"
        data-connection-state={session.state.value.type}
        className="relative min-h-0 flex-1 overflow-hidden"
      >
        <div ref={container} className="absolute inset-0" />
        {resource?.localHost && preferences && (
          <LocalWebGPUSceneView
            host={resource.localHost}
            theme={preferences.theme}
            enableSSAO={preferences.enableSSAO}
            viewportRendering={preferences.viewportRendering}
            shouldHighlightEdges={preferences.highlightEdges}
            fixedSizeGrid={preferences.fixedSizeGrid}
            backfaceColor={preferences.backfaceColor}
            pickingEnabled={
              behavior
                ? behavior.pickingEnabled.value
                : (selection?.pickingEnabled.value ?? false)
            }
            defaultPlaneVisibility={
              context.interactions.active.value?.defaultPlanes.value ??
              hiddenPlanes
            }
          />
        )}
        {context.interactions.views.value.map(({ id, Component }) => (
          <Component key={id} />
        ))}
        {BehaviorView && (
          <Suspense fallback={null}>
            <BehaviorView />
          </Suspense>
        )}
        {resource && (
          <KclViewControls
            resource={resource}
            target={viewport}
            shortcuts={context.cameraShortcuts.value}
            selectionActions={behavior?.selectionActions?.value}
          />
        )}
        <KclConnectionStatus session={session} />
      </div>
      {!workspace && <ModelingStatusBar context={context} />}
    </div>
  )
}

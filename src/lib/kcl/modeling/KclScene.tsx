import { ModelingStatusBar } from '@src/lib/kcl/modeling/ModelingStatusBar'
import type { ModelingViewRuntime as ModelingViewContext } from '@src/lib/kcl/registry/contract'
import { KclViewControls } from '@src/lib/kcl/modeling/KclViewControls'
import { useSignals } from '@preact/signals-react/runtime'
import { LocalWebGPUSceneView } from '@src/clientSideScene/localRenderer/LocalWebGPUSceneView'
import { isExecutionInterruption } from '@src/lang/executionInterruption'
import { KclConnectionStatus } from '@src/lib/kcl/modeling/KclConnectionStatus'
import { SceneExecutionWarning } from '@src/lib/kcl/scene/SceneExecutionWarning'
import { reportRejection } from '@src/lib/trap'
import { useEffect, useRef, Suspense } from 'react'

const hiddenPlanes = { xy: false, xz: false, yz: false }

/**
 * Renders one Modeling view using the session supplied by its mode context.
 * The effect's cleanup detaches presentation through `session.attach`; the mode
 * context owns the connection and native runtime independently of sibling views.
 */
export function KclScene({ context }: { context: ModelingViewContext }) {
  useSignals()
  const viewport = useRef<HTMLDivElement>(null)
  const container = useRef<HTMLDivElement>(null)
  const { session, viewExecution, attachCameraViewport } = context
  const resource = session.resource.value
  const behavior = context.behavior.presentation.value
  const BehaviorView = behavior?.Component
  const preferences = resource?.preferences.localRenderer.value
  const selection = resource?.selection
  const { error: executionError, running } = viewExecution.state.value
  const executionWarning =
    session.state.value.type === 'ready' &&
    !running &&
    executionError &&
    !isExecutionInterruption(executionError) ? (
      <SceneExecutionWarning
        error={executionError}
        program={resource?.runtime.attemptedProgram.value ?? null}
        onShowCode={() => {
          context
            .revealSource(viewExecution.sourceLocationForError(executionError))
            .catch(reportRejection)
        }}
      />
    ) : undefined
  useEffect(() => {
    if (container.current) return session.attach(container.current)
  }, [session])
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
  return (
    <div className="flex h-full min-h-0 w-full flex-col">
      <div ref={viewport} className="relative min-h-0 flex-1 overflow-hidden">
        <div ref={container} className="absolute inset-0" />
        {resource?.localHost && preferences ? (
          <LocalWebGPUSceneView
            host={resource.localHost}
            theme={preferences.theme}
            enableSSAO={preferences.enableSSAO}
            viewportRendering={preferences.viewportRendering}
            shouldHighlightEdges={preferences.highlightEdges}
            fixedSizeGrid={preferences.fixedSizeGrid}
            backfaceColor={preferences.backfaceColor}
            executionWarning={executionWarning}
            onSwitchToStreamingForMesh={() =>
              context.settings.send({
                type: 'set.modeling.useLocalRenderer',
                data: { level: 'user', value: false },
              })
            }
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
        ) : (
          executionWarning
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
      <ModelingStatusBar context={context} />
    </div>
  )
}

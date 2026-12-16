import { ModelingStatusBar } from '@src/lib/kcl/modeling/ModelingStatusBar'
import type { ModelingViewRuntime as ModelingViewContext } from '@src/lib/kcl/registry/contract'
import { KclViewControls } from '@src/lib/kcl/modeling/KclViewControls'
import { useSignals } from '@preact/signals-react/runtime'
import { LocalWebGPUSceneView } from '@src/clientSideScene/localRenderer/LocalWebGPUSceneView'
import { KclConnectionStatus } from '@src/lib/kcl/modeling/KclConnectionStatus'
import { SavedKclViewport } from '@src/lib/kcl/modeling/SavedKclViewport'
import Loading from '@src/components/Loading'
import { useCallback, useEffect, useRef, Suspense } from 'react'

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
  const liveStarted = useRef<number | undefined>(undefined)
  const { session, attachCameraViewport } = context
  const saved = context.savedScene
  const savedState = saved?.opening.state.value
  const isLive = !savedState || savedState.type === 'live'
  const preview =
    savedState?.type === 'saved'
      ? savedState.scene
      : savedState?.type === 'live' && saved?.opening.canRetain()
        ? savedState.previousScene
        : undefined
  const showingPreview = isLive && Boolean(preview)
  const resource = session.resource.value
  const behavior = context.behavior.presentation.value
  const BehaviorView = behavior?.Component
  const preferences = resource?.preferences.localRenderer.value
  const selection = resource?.selection
  useEffect(() => {
    if (isLive && container.current) {
      liveStarted.current = performance.now()
      return session.attach(container.current)
    }
  }, [isLive, session])
  const onLiveModelPresented = useCallback(() => {
    const start = liveStarted.current
    if (start !== undefined) {
      liveStarted.current = undefined
      performance.measure('Live scene first frame', { start })
    }
    const opening = saved?.opening
    const current = opening?.state.peek()
    if (current?.type === 'live' && current.previousScene)
      opening?.releasePreview()
  }, [saved?.opening])
  useEffect(() => {
    if (isLive && viewport.current)
      return attachCameraViewport(
        viewport.current,
        () => session.resource.value
      )
  }, [attachCameraViewport, isLive, session])
  useEffect(() => {
    if (viewport.current && behavior)
      return behavior.attachCommands(viewport.current)
  }, [behavior])
  return (
    <div className="flex h-full min-h-0 w-full flex-col">
      <div ref={viewport} className="relative min-h-0 flex-1 overflow-hidden">
        <div ref={container} className="absolute inset-0" />
        {savedState?.type === 'loading' && (
          <Loading
            dataTestId="loading-saved-scene"
            className="absolute inset-0 z-50"
          >
            Loading model…
          </Loading>
        )}
        {saved && preview && (
          <SavedKclViewport
            model={preview}
            opening={saved.opening}
            waitingForLive={showingPreview}
            settings={context.settings}
            preferences={saved.preferences}
            wasm={context.wasm}
            files={context.fileOperations}
            rememberCamera={session.rememberSavedSceneCamera}
            revealSource={saved.revealSource}
          />
        )}
        {isLive && resource?.localHost && preferences && (
          <LocalWebGPUSceneView
            host={resource.localHost}
            onModelPresented={onLiveModelPresented}
            savedModelVisible={showingPreview}
            theme={preferences.theme}
            enableSSAO={preferences.enableSSAO}
            viewportRendering={preferences.viewportRendering}
            shouldHighlightEdges={preferences.highlightEdges}
            fixedSizeGrid={preferences.fixedSizeGrid}
            backfaceColor={preferences.backfaceColor}
            pickingEnabled={
              !showingPreview &&
              (behavior
                ? behavior.pickingEnabled.value
                : (selection?.pickingEnabled.value ?? false))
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
        {isLive && (
          <KclConnectionStatus
            session={session}
            showingPreview={showingPreview}
          />
        )}
      </div>
      {isLive && <ModelingStatusBar context={context} />}
    </div>
  )
}

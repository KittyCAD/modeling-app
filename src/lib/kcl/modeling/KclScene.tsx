import { AreaCaptureContext } from '@src/lib/workspaces/AreaCaptureContext'
import { useAreaVisibility } from '@src/lib/workspaces/AreaPlacement'
import {
  ModelingToolbarContext,
  type ToolbarMode,
} from '@src/lib/kcl/modeling/toolbarMode'
import { hasPreviewTools } from '@src/lib/kcl/modeling/preview'
import { ShowToolbarButton } from '@src/lib/kcl/modeling/ShowToolbarButton'
import { isPlaywright } from '@src/lib/isPlaywright'
import Loading from '@src/components/Loading'
import type { EditorAreaGroup } from '@src/lib/editors/registry/contract'
import { ModelingStatusBar } from '@src/lib/kcl/modeling/ModelingStatusBar'
import { SavedKclViewport } from '@src/lib/kcl/modeling/SavedKclViewport'
import type { ModelingViewRuntime as ModelingViewContext } from '@src/lib/kcl/registry/contract'
import { Viewer } from '@src/lib/viewer/Viewer'
import { useSignal } from '@preact/signals-react'
import { useSignals } from '@preact/signals-react/runtime'
import {
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  Suspense,
} from 'react'
import { AreaPresentationContext } from '@src/lib/workspaces/AreaPresentationContext'
import { AreaMenuTarget } from '@src/lib/workspaces/AreaMenu'
import { getThemeBackgroundColor } from '@src/lib/theme'
import {
  getViewportBackgroundColor,
  getViewportTheme,
} from '@src/lib/settings/viewportRendering'
import type { KclSceneResource } from '@src/lib/kcl/scene/open'

function useModelingHeader(resource: KclSceneResource | undefined) {
  const menu = useContext(AreaMenuTarget)
  const appearance = resource?.preferences.appearance.value
  const streamed = resource?.presentation === 'streamed'
  let backgroundColor: string | undefined
  let forceDark = false
  if (appearance) {
    const { theme, viewportRendering } = appearance
    if (streamed) {
      forceDark = getViewportTheme(theme, viewportRendering) !== theme
      const { r, g, b } = getViewportBackgroundColor(theme, viewportRendering)
      backgroundColor = `rgb(${r * 255}, ${g * 255}, ${b * 255})`
    } else {
      backgroundColor = getThemeBackgroundColor(theme)
    }
  }
  useLayoutEffect(() => {
    const header = menu?.closest('header')
    if (!header || !backgroundColor) return
    header.style.backgroundColor = backgroundColor
    if (forceDark) header.classList.add('dark')
    return () => {
      header.style.removeProperty('background-color')
      if (forceDark) header.classList.remove('dark')
    }
  }, [menu, backgroundColor, forceDark])
  return { backgroundColor, forceDark }
}

/**
 * Renders one Modeling view using the session supplied by its mode context.
 */
export function KclScene({
  context,
  workspaceRole,
  presentationLifetime,
}: {
  context: ModelingViewContext
  instance?: EditorAreaGroup
  workspaceRole?: 'primary' | 'additional'
  presentationLifetime?: AbortSignal
}) {
  useSignals()
  const viewport = useRef<HTMLDivElement>(null)
  const liveStarted = useRef<number | undefined>(undefined)
  const { session } = context
  const saved = context.savedScene
  const savedState = saved?.opening.state.value
  const isLive = !savedState || savedState.type === 'live'
  const savedModel =
    savedState?.type === 'saved'
      ? savedState.scene
      : savedState?.type === 'live' && saved?.opening.canRetain()
        ? savedState.previousScene
        : undefined
  const showingSavedScene = isLive && Boolean(savedModel)
  useEffect(() => {
    if (isLive) liveStarted.current = performance.now()
  }, [isLive])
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
  const resource = session.resource.value
  const appearance = useModelingHeader(resource)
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
  const interaction = context.interactions.active.value
  const editingSketch =
    interaction?.id === 'kcl.sketch' && interaction.viewActive?.value
  const { config, projectReadOnly } = useContext(AreaPresentationContext)
  const interactive = hasPreviewTools(config)
  const { editor } = context.executor
  const toolbar = useSignal<ToolbarMode>('hidden')
  const showTools =
    interactive &&
    context.preview?.value &&
    !editor.readOnly.value &&
    !projectReadOnly
  const preview =
    (interactive && !showTools) ||
    (context.preview?.value && interaction?.id !== 'kcl.sketch')
  const BehaviorView = behavior?.Component
  const loadingToolbar =
    showTools && toolbar.value === 'hidden' ? (
      <ShowToolbarButton disabledReason="Wait for the model to finish loading." />
    ) : null
  const capture = useContext(AreaCaptureContext)
  const visible = useAreaVisibility()
  useLayoutEffect(() => {
    const target = viewport.current
    if (
      !capture ||
      !visible ||
      !target ||
      !resource ||
      workspaceRole === 'additional' ||
      capture.editorId !== context.executor.editor.id
    )
      return
    const source = { target, capture: () => resource.captureScreenshot() }
    capture.source.value = source
    return () => {
      if (capture.source.peek() === source) capture.source.value = undefined
    }
  }, [capture, visible, resource, context, workspaceRole])
  useEffect(() => {
    if (
      isLive &&
      !showingSavedScene &&
      viewport.current &&
      behavior &&
      !preview
    )
      return behavior.attachCommands(viewport.current)
  }, [behavior, isLive, preview, showingSavedScene])
  useEffect(() => {
    if (isLive && !showingSavedScene && workspaceRole === 'primary' && !preview)
      return behavior?.offerCommandsInPalette?.()
  }, [behavior, isLive, showingSavedScene, workspaceRole, preview])
  useEffect(() => {
    // Starting a sketch from the Feature Tree leaves focus on the plane
    // button. Give tool shortcuts to the viewport that opened the sketch.
    if (editingSketch) viewport.current?.focus({ preventScroll: true })
  }, [editingSketch])

  return (
    <div className="relative flex h-full min-h-0 w-full flex-col">
      <Viewer
        inspectionOnly={false}
        context={context}
        viewport={viewport}
        presentationLifetime={presentationLifetime}
        live={isLive}
        savedModelVisible={showingSavedScene}
        onModelPresented={onLiveModelPresented}
        planes={interaction?.defaultPlanes.value}
        pickingEnabled={behavior?.pickingEnabled.value}
        sketching={interaction?.id === 'kcl.sketch'}
        selectionActions={behavior?.selectionActions?.value}
      >
        {savedState?.type === 'loading' && (
          <Loading
            className="absolute inset-0 z-50"
            dataTestId="loading-saved-scene"
          >
            Loading model…
          </Loading>
        )}
        {saved && savedModel && (
          <SavedKclViewport
            model={savedModel}
            opening={saved.opening}
            waitingForLive={showingSavedScene}
            settings={context.settings}
            preferences={saved.preferences}
            wasm={context.wasm}
            files={context.fileOperations}
            rememberCamera={session.rememberSavedSceneCamera}
            revealSource={saved.revealSource}
          />
        )}
        {context.interactions.views.value.map(({ id, Component }) => (
          <Component key={id} />
        ))}
        {BehaviorView && (!preview || showTools) ? (
          <Suspense fallback={loadingToolbar}>
            <ModelingToolbarContext.Provider
              value={showTools ? toolbar : undefined}
            >
              <BehaviorView />
            </ModelingToolbarContext.Provider>
          </Suspense>
        ) : (
          loadingToolbar
        )}
      </Viewer>
      {isLive && (
        <ModelingStatusBar
          context={context}
          workspace={workspaceRole ? appearance : undefined}
        />
      )}
    </div>
  )
}

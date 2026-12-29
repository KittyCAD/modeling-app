import { AreaCaptureContext } from '@src/lib/workspaces/AreaCaptureContext'
import { useAreaVisibility } from '@src/lib/workspaces/AreaPlacement'
import {
  ModelingToolbarContext,
  type ToolbarMode,
} from '@src/lib/kcl/modeling/toolbarMode'
import { hasPreviewTools } from '@src/lib/kcl/modeling/preview'
import { ShowToolbarButton } from '@src/lib/kcl/modeling/ShowToolbarButton'
import { isPlaywright } from '@src/lib/isPlaywright'
import type { EditorAreaGroup } from '@src/lib/editors/registry/contract'
import { ModelingStatusBar } from '@src/lib/kcl/modeling/ModelingStatusBar'
import type { ModelingViewRuntime as ModelingViewContext } from '@src/lib/kcl/registry/contract'
import { Viewer } from '@src/lib/viewer/Viewer'
import { useSignal } from '@preact/signals-react'
import { useSignals } from '@preact/signals-react/runtime'
import { useContext, useEffect, useLayoutEffect, useRef, Suspense } from 'react'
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
  const { session } = context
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
  const sketchCanvas = resource?.sceneInfra?.camControls.domElement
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
    if (viewport.current && behavior && !preview)
      return behavior.attachCommands(viewport.current)
  }, [behavior, preview])
  useEffect(() => {
    if (workspaceRole === 'primary' && !preview)
      return behavior?.offerCommandsInPalette?.()
  }, [behavior, workspaceRole, preview])
  useEffect(() => {
    // Starting a sketch from the Feature Tree leaves focus on the plane
    // button. Give tool shortcuts to the viewport that opened the sketch.
    const element = viewport.current
    if (!editingSketch || !element) return
    const target =
      sketchCanvas && element.contains(sketchCanvas) ? sketchCanvas : element
    target.focus({ preventScroll: true })
  }, [editingSketch, sketchCanvas])

  return (
    <div className="relative flex h-full min-h-0 w-full flex-col">
      <Viewer
        inspectionOnly={false}
        context={context}
        viewport={viewport}
        presentationLifetime={presentationLifetime}
        planes={interaction?.defaultPlanes.value}
        pickingEnabled={behavior?.pickingEnabled.value}
        sketching={interaction?.id === 'kcl.sketch'}
        selectionActions={behavior?.selectionActions?.value}
      >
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
      <ModelingStatusBar
        context={context}
        workspace={workspaceRole ? appearance : undefined}
      />
    </div>
  )
}

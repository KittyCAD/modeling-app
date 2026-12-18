import { isPlaywright } from '@src/lib/isPlaywright'
import type { EditorAreaGroup } from '@src/lib/editors/registry/contract'
import { ModelingStatusBar } from '@src/lib/kcl/modeling/ModelingStatusBar'
import type { ModelingViewRuntime as ModelingViewContext } from '@src/lib/kcl/registry/contract'
import { KclViewControls } from '@src/lib/kcl/modeling/KclViewControls'
import { useSignals } from '@preact/signals-react/runtime'
import { LocalWebGPUSceneView } from '@src/clientSideScene/localRenderer/LocalWebGPUSceneView'
import { KclConnectionStatus } from '@src/lib/kcl/modeling/KclConnectionStatus'
import { useContext, useEffect, useLayoutEffect, useRef, Suspense } from 'react'
import { AreaMenuTarget } from '@src/lib/workspaces/AreaMenu'
import { getThemeBackgroundColor } from '@src/lib/theme'
import {
  getViewportBackgroundColor,
  getViewportTheme,
} from '@src/lib/settings/viewportRendering'
import type { KclSceneResource } from '@src/lib/kcl/scene/open'

const hiddenPlanes = { xy: false, xz: false, yz: false }

function useModelingHeader(resource: KclSceneResource | undefined) {
  const menu = useContext(AreaMenuTarget)
  const appearance = resource?.preferences.appearance.value
  const streamed = resource?.presentation === 'streamed'
  useLayoutEffect(() => {
    const header = menu?.closest('header')
    if (!header || !appearance) return

    const { theme, viewportRendering } = appearance
    const forceDark =
      streamed && getViewportTheme(theme, viewportRendering) !== theme
    if (streamed) {
      const { r, g, b } = getViewportBackgroundColor(theme, viewportRendering)
      header.style.backgroundColor = `rgb(${r * 255}, ${g * 255}, ${b * 255})`
    } else {
      header.style.backgroundColor = getThemeBackgroundColor(theme)
    }
    if (forceDark) header.classList.add('dark')
    return () => {
      header.style.removeProperty('background-color')
      if (forceDark) header.classList.remove('dark')
    }
  }, [menu, appearance, streamed])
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
  const container = useRef<HTMLDivElement>(null)
  const { session, attachScene, attachCameraViewport } = context
  const resource = session.resource.value
  useModelingHeader(resource)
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
  const preview =
    context.preview?.value &&
    context.interactions.active.value?.id !== 'kcl.sketch'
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
    if (editingSketch) viewport.current?.focus({ preventScroll: true })
  }, [editingSketch])

  return (
    <div className="flex h-full min-h-0 w-full flex-col">
      <div
        ref={viewport}
        data-testid="stream"
        data-modeling-viewport=""
        tabIndex={-1}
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
            settings={context.settings}
            sketching={interaction?.id === 'kcl.sketch'}
            resource={resource}
            target={viewport}
            shortcuts={context.cameraShortcuts.value}
            selectionActions={behavior?.selectionActions?.value}
          />
        )}
        <KclConnectionStatus session={session} />
      </div>
      {!workspaceRole && <ModelingStatusBar context={context} />}
    </div>
  )
}

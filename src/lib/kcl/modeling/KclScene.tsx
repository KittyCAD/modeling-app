import {
  HomePreviewContext,
  HomePreviewActionsContext,
  HomeToolbarContext,
  useHomeToolbarMode,
} from '@src/lib/projectSession/next/HomePreviewContext'
import { ActionButton } from '@src/components/ActionButton'
import { CustomIcon } from '@src/components/CustomIcon'
import { isPlaywright } from '@src/lib/isPlaywright'
import type { EditorAreaGroup } from '@src/lib/editors/registry/contract'
import {
  HomeModelingShortcuts,
  HomeToolbarButton,
} from '@src/lib/kcl/modeling/HomeModelingShortcuts'
import { ModelingStatusBar } from '@src/lib/kcl/modeling/ModelingStatusBar'
import type { ModelingViewRuntime as ModelingViewContext } from '@src/lib/kcl/registry/contract'
import { Viewer } from '@src/lib/viewer/Viewer'
import { useSignals } from '@preact/signals-react/runtime'
import { useContext, useEffect, useLayoutEffect, useRef, Suspense } from 'react'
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
  const homePreview = useContext(HomePreviewContext)
  const { openDesign, openArea, arrangement, projectReadOnly } = useContext(
    HomePreviewActionsContext
  )
  const { editor } = context.executor
  const source = editor.src.value
  const toolbar = useHomeToolbarMode(
    editor,
    homePreview ? arrangement : undefined
  )
  const homeTools =
    homePreview && context.preview?.value && !editor.readOnly.value
  const preview =
    (homePreview && !homeTools) ||
    (context.preview?.value && interaction?.id !== 'kcl.sketch')
  const BehaviorView = behavior?.Component
  const loadingToolbar =
    homeTools && !projectReadOnly && toolbar.value === 'hidden' ? (
      <HomeToolbarButton disabledReason="Wait for the model to finish loading." />
    ) : null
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
        {BehaviorView && (!preview || homeTools) ? (
          <Suspense fallback={loadingToolbar}>
            <HomeToolbarContext.Provider
              value={homeTools ? toolbar : undefined}
            >
              <BehaviorView />
            </HomeToolbarContext.Provider>
          </Suspense>
        ) : (
          loadingToolbar
        )}
      </Viewer>
      {homePreview && openArea && <HomeModelingShortcuts openArea={openArea} />}
      {openDesign && source && (
        <div
          data-home-design=""
          className="flex items-center justify-end border-t b-4 p-2"
        >
          <ActionButton
            Element="button"
            type="button"
            variant="primary"
            size="sm"
            onClick={() => openDesign(source)}
          >
            <CustomIcon name="arrowRight" aria-hidden="true" />
            <span>Open in Design</span>
          </ActionButton>
        </div>
      )}
      <ModelingStatusBar
        context={context}
        workspace={workspaceRole ? appearance : undefined}
      />
    </div>
  )
}

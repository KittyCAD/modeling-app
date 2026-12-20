import { useModelingPreview } from '@src/lib/kcl/modeling/preview'
import { isPlaywright } from '@src/lib/isPlaywright'
import type { EditorAreaGroup } from '@src/lib/editors/registry/contract'
import { ModelingStatusBar } from '@src/lib/kcl/modeling/ModelingStatusBar'
import type { ModelingViewRuntime as ModelingViewContext } from '@src/lib/kcl/registry/contract'
import { Viewer } from '@src/lib/viewer/Viewer'
import { useSignals } from '@preact/signals-react/runtime'
import { useEffect, useRef, Suspense } from 'react'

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
  useModelingPreview(context)
  const viewport = useRef<HTMLDivElement>(null)
  const { session } = context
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
  const interaction = context.interactions.active.value
  const editingSketch =
    interaction?.id === 'kcl.sketch' && interaction.viewActive?.value
  const preview =
    context.preview?.value &&
    context.interactions.active.value?.id !== 'kcl.sketch'
  const BehaviorView = behavior?.Component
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
        {BehaviorView && (
          <Suspense fallback={null}>
            <BehaviorView />
          </Suspense>
        )}
      </Viewer>
      {!workspaceRole && <ModelingStatusBar context={context} />}
    </div>
  )
}

import { selectionMenu } from '@src/lib/kcl/modeling/selectionMenu'
import { ModelingStatusBar } from '@src/lib/kcl/modeling/ModelingStatusBar'
import type { ModelingViewRuntime as ModelingViewContext } from '@src/lib/kcl/registry/contract'
import { CadViewport } from '@src/lib/cadViewport/CadViewport'
import { useSignals } from '@preact/signals-react/runtime'
import { KclConnectionStatus } from '@src/lib/kcl/modeling/KclConnectionStatus'
import { useContext, useEffect, useRef, Suspense } from 'react'
import { SceneConnectionPolicyContext } from '@src/lib/kcl/modeling/SceneConnectionPolicyContext'

const hiddenPlanes = { xy: false, xz: false, yz: false }

/**
 * Renders one Modeling view using the session supplied by its mode context.
 * The session owns the native runtime. The layout can supply a policy that
 * lends its engine connection to the next Modeling view on detach.
 */
export function KclScene({ context }: { context: ModelingViewContext }) {
  useSignals()
  const viewport = useRef<HTMLDivElement>(null)
  const container = useRef<HTMLDivElement>(null)
  const { session, attachCameraViewport } = context
  const connectionPolicy = useContext(SceneConnectionPolicyContext)
  const resource = session.resource.value
  const behavior = context.behavior.presentation.value
  const docked = context.docked?.value
  const BehaviorView = behavior?.Component
  const preferences = resource?.preferences.localRenderer.value
  const selection = resource?.selection
  useEffect(() => {
    if (container.current)
      return session.attach(container.current, connectionPolicy)
  }, [session, connectionPolicy])
  useEffect(() => {
    if (viewport.current && behavior)
      return behavior.attachCommands(viewport.current)
  }, [behavior])
  useEffect(() => {
    if (docked) return behavior?.offerCommandsInPalette?.()
  }, [behavior, docked])
  return (
    <div className="flex h-full min-h-0 w-full flex-col">
      <CadViewport
        viewport={viewport}
        resource={resource}
        attach={attachCameraViewport}
        shortcuts={context.cameraShortcuts.value}
        menuItems={selectionMenu(behavior?.selectionActions?.value)}
        preferences={preferences}
        pickingEnabled={
          behavior
            ? behavior.pickingEnabled.value
            : (selection?.pickingEnabled.value ?? false)
        }
        planes={
          context.interactions.active.value?.defaultPlanes.value ?? hiddenPlanes
        }
        surface={<div ref={container} className="absolute inset-0" />}
      >
        {context.interactions.views.value.map(({ id, Component }) => (
          <Component key={id} />
        ))}
        {BehaviorView && (
          <Suspense fallback={null}>
            <BehaviorView />
          </Suspense>
        )}
        <KclConnectionStatus session={session} />
      </CadViewport>
      {/* TODO: Restore <ModelingStatusBar context={context} /> in the project
          shell as users transition to independent Modeling views. */}
      {!docked && <ModelingStatusBar context={context} />}
    </div>
  )
}

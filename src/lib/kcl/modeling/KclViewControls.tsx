import type { SettingsRegistryService } from '@src/registry/contracts/settings'
import type { CameraShortcutHints } from '@src/lib/cameraViewCommands'
import type { ReadonlySignal } from '@preact/signals-core'
import { useSignals } from '@preact/signals-react/runtime'
import { lazy, Suspense } from 'react'
import type { RefObject } from 'react'
import type { SceneInfra } from '@src/clientSideScene/sceneInfra'
import {
  sketchGridMenuItems,
  createCameraViewMenuItems,
} from '@src/components/CameraViewMenu'
import {
  ContextMenu,
  ContextMenuItem,
  ContextMenuDivider,
} from '@src/components/ContextMenu'
import type { KclSceneResource } from '@src/lib/kcl/scene/open'
import type { ModelingSelectionActions } from '@src/lib/kcl/modeling/behavior'
import { reportRejection } from '@src/lib/trap'
import type { ResolvedTheme } from '@src/lib/theme'

const GizmoView = lazy(async () => ({
  default: (await import('@src/components/gizmo/GizmoView')).GizmoView,
}))

/** Camera presentation borrowed by this view; the scene resource owns its lifetime. */
export interface KclViewControlHost {
  id: string
  sceneInfra: Pick<SceneInfra, 'camControls'>
  theme: ReadonlySignal<ResolvedTheme>
  gizmoType: ReadonlySignal<'axis' | 'cube'>
  toggleGizmo: () => void
  reset: () => Promise<void>
}

export function KclViewControls({
  settings,
  sketching,
  resource,
  target,
  shortcuts,
  inspectionOnly = false,
  selectionActions,
}: {
  settings: SettingsRegistryService
  sketching: boolean
  resource: KclSceneResource
  shortcuts?: CameraShortcutHints
  inspectionOnly?: boolean
  selectionActions?: ModelingSelectionActions
  target: RefObject<HTMLDivElement | null>
}) {
  useSignals()
  const host = resource.viewControls
  const disabled = resource.runtime.executing.value
  const selected = resource.selection.displayed.value.length > 0
  const camera = host?.sceneInfra.camControls
  if (!host || !camera) return null
  const shouldOpenContextMenu = (event: MouseEvent) =>
    event.button === 2 && !camera.wasDragging
  const { showSketchGrid, snapToGrid } = settings.current.value.modeling
  const cameraMenuItems = createCameraViewMenuItems({
    camera,
    shortcuts,
    reset: host.reset,
    center: () => camera.centerOnSelection(),
    disabled,
    centerDisabled: disabled || !selected,
  })
  const items = [
    ...(inspectionOnly
      ? []
      : [
          <ContextMenuItem
            key="view-source"
            disabled={!selectionActions?.revealSource}
            onClick={() => {
              selectionActions?.revealSource?.().catch(reportRejection)
            }}
          >
            View KCL source code
          </ContextMenuItem>,
        ]),
    <ContextMenuDivider key="gizmo-divider" />,
    <ContextMenuItem key="gizmo-toggle" onClick={host.toggleGizmo}>
      {host.gizmoType.value === 'axis' ? 'Use cube gizmo' : 'Use axis gizmo'}
    </ContextMenuItem>,
    ...(inspectionOnly
      ? []
      : [
          <ContextMenuDivider key="sketch-divider" />,
          <ContextMenuItem
            key="start-sketch-on-selection"
            disabled={!selectionActions?.startSketch}
            onClick={selectionActions?.startSketch}
          >
            Start sketch on selection
          </ContextMenuItem>,
          ...sketchGridMenuItems(
            settings,
            sketching,
            showSketchGrid.currentSignal.value,
            snapToGrid.currentSignal.value
          ),
        ]),
  ]
  return (
    <>
      <ContextMenu
        data-testid="view-controls-menu"
        key={host.id}
        menuTargetElement={target}
        event="mouseup"
        guard={shouldOpenContextMenu}
        callback={(event) => {
          if (camera.localCameraMode && shouldOpenContextMenu(event)) {
            camera.domElement.focus({ preventScroll: true })
          }
        }}
        items={[...cameraMenuItems, ...items]}
      />
      <div className="absolute bottom-2 right-2 z-40">
        <Suspense fallback={null}>
          <GizmoView
            key={host.id}
            sceneInfra={host.sceneInfra}
            gizmoType={host.gizmoType.value}
            theme={host.theme.value}
            cameraMenuItems={cameraMenuItems}
            menuItems={items}
            disabled={disabled}
          />
        </Suspense>
      </div>
    </>
  )
}

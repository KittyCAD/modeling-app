import { shouldLockViewControls } from '@src/components/viewControlMenuUtils'
import type { Selections } from '@src/machines/modelingSharedTypes'
import type { SceneInput } from '@src/lib/kcl/scene/controls'
import type { ControllerTarget } from '@src/lib/kcl/modeling/interaction'
import { cameraShortcutHints } from '@src/lib/cameraViewCommands'
import {
  keymapService,
  keymapScopesFacet,
} from '@src/registry/contracts/keymap'
import {
  sketchGridMenuItems,
  createCameraViewMenuItems,
} from '@src/components/CameraViewMenu'
import { useMemo } from 'react'

import { useSignals } from '@preact/signals-react/runtime'
import {
  ContextMenuDivider,
  ContextMenuItem,
} from '@src/components/ContextMenu'
import { selectSketchPlane } from '@src/lib/selectSketchPlane'
import type { EngineSceneViewExtensionProps } from '@src/registry/contracts/engineScene'
import { getSelectedSketchTarget } from '@src/lang/queryAst'
import { useApp } from '@src/lib/boot'

import { DefaultLayoutPaneID } from '@src/lib/layout'
import { resetCameraPosition } from '@src/lib/resetCameraPosition'
import toast from 'react-hot-toast'

export function useViewControlMenuItems({
  selectionRanges,
  fields,
  sketching,
  modelingSend,
}: {
  selectionRanges: Selections
  fields: ControllerTarget & Pick<SceneInput, 'sceneInfra'>
  sketching: boolean
  modelingSend: EngineSceneViewExtensionProps['modelingSend']
}) {
  useSignals()
  const { settings, layout, registry } = useApp()
  const keymap = registry.optional(keymapService)
  const cameraKeymap = keymap?.keymap.value
  const cameraScopes = keymap?.getCurrentScopes()
  const cameraScopeMetadata = registry.observe(keymapScopesFacet).value
  const planeOrFaceId = getSelectedSketchTarget(selectionRanges)

  const settingsValues = settings.useSettings()
  const shouldLockView = shouldLockViewControls(
    sketching,
    settingsValues.app.allowOrbitInSketchMode.current
  )
  const showSketchGrid = settingsValues.modeling.showSketchGrid.current
  const snapToGrid = settingsValues.modeling.snapToGrid.current
  const gizmoType = settingsValues.modeling.gizmoType.current

  // Check if there's a valid selection with source range for "View KCL source code"
  const firstValidSelection = useMemo(() => {
    return selectionRanges.graphSelections.find((selection) => {
      return (
        selection.codeRef?.range &&
        selection.codeRef.range[0] !== undefined &&
        selection.codeRef.range[1] !== undefined
      )
    })
  }, [selectionRanges.graphSelections])

  const menuItems = useMemo(
    () => [
      ...createCameraViewMenuItems({
        camera: fields.sceneInfra.camControls,
        shortcuts:
          cameraKeymap && cameraScopes
            ? cameraShortcutHints(
                cameraKeymap,
                { type: 'legacy' },
                cameraScopes,
                cameraScopeMetadata
              )
            : undefined,
        disabled: shouldLockView,
        reset: () =>
          resetCameraPosition({
            sceneInfra: fields.sceneInfra,
            settingsActor: settings.actor,
          }),
        center: async () => {
          modelingSend({ type: 'Center camera on selection' })
        },
      }),
      <ContextMenuItem
        key="go-to-selection"
        onClick={() => {
          if (firstValidSelection?.codeRef?.range) {
            // First, open the code pane if it's not already open
            layout.openPane(DefaultLayoutPaneID.Code)

            // Navigate to the source code location
            modelingSend({
              type: 'Set selection',
              data: {
                selectionType: 'singleCodeCursor',
                selection: firstValidSelection,
                scrollIntoView: true,
              },
            })
          } else {
            toast.error(
              'No valid selection with source range found. Please select a valid element.'
            )
          }
        }}
        disabled={!firstValidSelection}
      >
        View KCL source code
      </ContextMenuItem>,
      <ContextMenuDivider />,
      <ContextMenuItem
        onClick={() => {
          settings.send({
            type: 'set.modeling.gizmoType',
            data: {
              level: 'user',
              value: gizmoType === 'axis' ? 'cube' : 'axis',
            },
          })
        }}
      >
        {gizmoType === 'axis' ? 'Use cube gizmo' : 'Use axis gizmo'}
      </ContextMenuItem>,
      <ContextMenuDivider />,
      <ContextMenuItem
        onClick={() => {
          if (planeOrFaceId) {
            modelingSend({
              type: 'Enter sketch',
              data: { forceNewSketch: true, keepDefaultPlaneVisibility: true },
            })

            void selectSketchPlane(planeOrFaceId, fields)
          }
        }}
        disabled={!planeOrFaceId}
      >
        Start sketch on selection
      </ContextMenuItem>,
      ...sketchGridMenuItems(settings, sketching, showSketchGrid, snapToGrid),
    ],
    [
      shouldLockView,
      cameraKeymap,
      cameraScopes,
      cameraScopeMetadata,
      planeOrFaceId,
      firstValidSelection,
      modelingSend,
      sketching,
      showSketchGrid,
      snapToGrid,
      gizmoType,
      layout,
      fields,
      settings,
    ]
  )
  return { menuItems, gizmoType }
}

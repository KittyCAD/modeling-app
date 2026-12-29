import type { SceneInfra } from '@src/clientSideScene/sceneInfra'
import type { SceneEntities } from '@src/clientSideScene/sceneEntities'
import type { SelectionFilterTarget } from '@src/lib/selectionFilterUtils'

import { setSelectionFilter } from '@src/lib/selectionFilterUtils'
import { tryEnterSketchOnDoubleClickFromScene } from '@src/lib/kcl/scene/activateEntity'
import { reportRejection } from '@src/lib/trap'
import type { ModelingServices } from '@src/lib/kcl/modeling/sessionController'
import type { ModelingMachineInput } from '@src/machines/modelingSharedTypes'

/** Input state and picking resources local to one open scene. */
export interface SceneInput {
  sceneInfra: SceneInfra
  sceneEntitiesManager: SceneEntities
  selectionFilter: SelectionFilterTarget['selectionFilter']
  isShiftDown: boolean
}
/** Scene effects belong to the view. Pointer callbacks must never capture a transition's snapshot. */
export function sceneControls({
  fields: kclManager,
  engineCommandManager,
}: Pick<
  ModelingMachineInput,
  'fields' | 'engineCommandManager'
>): ModelingServices['controls'] {
  const { sceneInfra } = kclManager
  return {
    restoreScene() {
      const camera = sceneInfra.camControls
      camera.cancelSketchCameraTransition()
      camera.enablePan = true
      camera.enableRotate = true
      camera.syncDirection = 'engineToClient'
      sceneInfra.resetMouseListeners()
      sceneInfra.setCallbacks({
        onClick(args) {
          if (args?.mouseEvent?.detail !== 2) return
          return tryEnterSketchOnDoubleClickFromScene(
            args,
            sceneInfra.renderer.domElement,
            { engineCommandManager, kclManager, sceneInfra }
          ).catch(reportRejection)
        },
      })
    },
    enterSketch() {
      const camera = sceneInfra.camControls
      camera.syncDirection = 'clientToEngine'
      camera.enableRotate = camera._setting_allowOrbitInSketchMode
    },
    centerOnSelection() {
      sceneInfra.camControls.centerOnSelection().catch(reportRejection)
    },
    animate() {
      sceneInfra.animate()
    },
    stop() {
      sceneInfra.stop()
    },
    setPlanes(visible) {
      const change = visible ? kclManager.showPlanes() : kclManager.hidePlanes()
      change.catch(reportRejection)
    },
    setPlane(id, visible) {
      engineCommandManager.setPlaneHidden(id, !visible).catch(reportRejection)
    },
    filter(face) {
      setSelectionFilter(kclManager, face ? ['face', 'object'] : undefined)
    },
  }
}

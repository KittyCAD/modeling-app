import {
  cameraViewDefinitions,
  type CameraViewAction,
} from '@src/lib/cameraViewCommands'
import { createViewportFocus } from '@src/lib/cadViewport/commandFocus'
import { ZOOM_TO_FIT_PADDING } from '@src/lib/constants'
import type { ReadonlySignal } from '@preact/signals-core'
import type { CadViewControlHost } from '@src/lib/cadViewport/CadViewControls'

export interface CameraTarget {
  viewControls?: CadViewControlHost
  runtime: { executing: ReadonlySignal<boolean> }
  selection: { displayed: ReadonlySignal<readonly unknown[]> }
}

/** A mounted viewport supplies its current scene, including after reconnects. */
export type AttachCameraViewport = (
  element: HTMLElement,
  readScene: () => CameraTarget | undefined
) => () => void

/** Owns only command targeting; camera and selection remain owned by each scene. */
export function createCameraCommands(preserveFocus: () => boolean) {
  const focus = createViewportFocus<CameraTarget>(preserveFocus)
  const { focused } = focus
  const readReadyScene = () => {
    const scene = focused.value?.readScene()
    return scene?.viewControls && !scene.runtime.executing.value
      ? scene
      : undefined
  }
  return {
    ...focus,
    available: (selectionRequired = false) => {
      const scene = readReadyScene()
      return (
        !!scene &&
        (!selectionRequired || scene.selection.displayed.value.length > 0)
      )
    },
    run: (action: CameraViewAction) => {
      const scene = readReadyScene()
      const host = scene?.viewControls
      if (!scene || !host) return false
      const definition = cameraViewDefinitions.find(
        (candidate) => candidate.id === action
      )
      if (!definition) return false
      if ('axis' in definition)
        return host.sceneInfra.camControls.updateCameraToAxis(definition.axis)
      switch (definition.id) {
        case 'fit':
          return host.sceneInfra.camControls.zoomToFit({
            padding: ZOOM_TO_FIT_PADDING,
          })
        case 'reset':
          return host.reset()
        case 'center':
          return scene.selection.displayed.value.length > 0
            ? host.sceneInfra.camControls.centerOnSelection()
            : false
      }
    },
  }
}

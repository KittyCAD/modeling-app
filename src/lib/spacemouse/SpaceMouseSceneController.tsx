import { useEffect, useRef } from 'react'

import { shouldLockViewControls } from '@src/components/viewControlMenuUtils'
import { useModelingContext } from '@src/hooks/useModelingContext'
import { useApp, useSingletons } from '@src/lib/boot'
import { attachSceneKeyboardFocus } from '@src/lib/kcl/scene/selectionAdapter'
import { attachSpaceMouse } from '@src/lib/spacemouse/spaceMouseController'

export function SpaceMouseSceneController() {
  const {
    kclManager: { sceneInfra },
  } = useSingletons()
  const { state } = useModelingContext()
  const { settings } = useApp()
  const settingsValues = settings.useSettings()
  const rotationLocked = useRef(false)
  rotationLocked.current = shouldLockViewControls(
    state,
    settingsValues.app.allowOrbitInSketchMode.current
  )

  useEffect(() => {
    if (!sceneInfra.camControls.localCameraMode) return
    const stopFocus = attachSceneKeyboardFocus(
      sceneInfra.camControls.domElement
    )
    const stopSpaceMouse = attachSpaceMouse(
      sceneInfra,
      () => !rotationLocked.current
    )
    return () => {
      stopSpaceMouse()
      stopFocus()
    }
  }, [sceneInfra])

  return null
}

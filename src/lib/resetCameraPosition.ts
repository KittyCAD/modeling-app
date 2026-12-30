import type { CameraProjectionType } from '@rust/kcl-lib/bindings/CameraProjectionType'
import type { SceneInfra } from '@src/clientSideScene/sceneInfra'
import { isPlaywright } from '@src/lib/isPlaywright'
import type { SettingsActorType } from '@src/machines/settingsMachine'

/**
 * Reset the camera position to a baseline, which is isometric for
 * normal users and a deprecated "front-down" view for playwright tests.
 *
 * Gotcha: Playwright E2E tests will be zoom_to_fit, when you try to recreate the e2e test manually
 * your localhost will do view_isometric. Turn this boolean on to have the same experience when manually
 * debugging e2e tests
 */
export async function resetCameraPosition({
  sceneInfra,
  settingsActor,
}: {
  sceneInfra: SceneInfra
  settingsActor: SettingsActorType
}) {
  return resetCameraForProjection(
    sceneInfra,
    settingsActor.getSnapshot().context.modeling.cameraProjection.current
  )
}

export async function resetCameraForProjection(
  sceneInfra: SceneInfra,
  cameraProjection: CameraProjectionType
) {
  // We need a padding of 0.1 for zoom_to_fit for all E2E tests since they were originally
  // written with zoom_to_fit with padding 0.1
  const padding = 0.1
  if (isPlaywright()) {
    await sceneInfra.camControls.zoomToFit({ padding })
  } else {
    // We need to keep the users projection setting when resetting their camera
    await sceneInfra.camControls.setCameraProjection(cameraProjection)

    await sceneInfra.camControls.viewIsometric({ padding })
  }
}

/**
 * Reset the camera after an execution. The local renderer loads the new model
 * only after the execution, so it resets once that model is on screen.
 */
export async function resetCameraAfterExecution({
  sceneInfra,
  settingsActor,
  respectManualInteraction = false,
}: {
  sceneInfra: SceneInfra
  settingsActor: SettingsActorType
  respectManualInteraction?: boolean
}) {
  if (sceneInfra.localRenderer) {
    sceneInfra.localRenderer.resetCameraAfterModelLoad({
      respectManualInteraction,
    })
  } else {
    await resetCameraPosition({ sceneInfra, settingsActor })
  }
}

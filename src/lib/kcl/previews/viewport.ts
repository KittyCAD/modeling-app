import { signal } from '@preact/signals-core'
import type { LocalRendererHost } from '@src/clientSideScene/localRenderer/host'
import { SceneInfra } from '@src/clientSideScene/sceneInfra'
import { ConnectionManager } from '@src/lib/engineConnection/connectionManager'
import type { PreviewModel } from '@src/lib/kcl/previews/cache'
import {
  applySceneOverlayTheme,
  createCameraInputApplier,
} from '@src/lib/kcl/scene/applyPreferences'
import type { ScenePresentationPreferences } from '@src/lib/kcl/scene/presentationPreferences'
import {
  attachSceneCanvas,
  createSceneElement,
} from '@src/lib/kcl/scene/scenePresentation'
import {
  observeViewportDensity,
  resizeSceneCanvas,
} from '@src/lib/kcl/scene/viewport'
import { observeResize } from '@src/lib/observeResize'
import { reportRejection } from '@src/lib/trap'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import type { SettingsRegistryService } from '@src/registry/contracts/settings'

/** Present an exported model without connecting the camera or selection to an engine. */
export function createPreviewViewport(
  container: HTMLElement,
  model: PreviewModel,
  wasm: ModuleType,
  settings: SettingsRegistryService,
  preferences: ScenePresentationPreferences
) {
  // SceneInfra uses the command manager even in local camera mode. Never start it.
  const commands = new ConnectionManager({ settingsActor: settings.actor })
  const sceneInfra = new SceneInfra(commands, Promise.resolve(wasm), () =>
    settings.current.peek()
  )
  const element = createSceneElement()
  const host: LocalRendererHost = {
    commands,
    sceneInfra,
    settingsActor: settings.actor,
    executionEvents: new EventTarget(),
    executing: signal(false),
    sceneGeneration: signal(1),
    currentSceneGeneration: () => 1,
    selectionFilter: signal([]),
    artifacts: () => model.artifacts,
    defaultView: () => model.defaultView,
    defaultPlanes: () => model.defaultPlanes,
    hasErrors: () => false,
    exportModel: async () => [{ name: 'preview.glb', contents: model.glb }],
  }
  let stopDensity: (() => void) | undefined
  let stopResize: (() => void) | undefined
  function dispose() {
    stopResize?.()
    stopDensity?.()
    sceneInfra.localRenderer?.dispose()
    sceneInfra.localRenderer = null
    sceneInfra.dispose()
    element.remove()
  }
  try {
    sceneInfra.baseUnit = model.unit
    attachSceneCanvas(element, sceneInfra)
    container.append(element)
    const controls = sceneInfra.camControls
    controls.localCameraMode = true
    controls.resetLocalCameraToDefaultView()
    const camera = preferences.camera.peek()
    controls.enableTouchControls = camera.enableTouchControls
    createCameraInputApplier(controls)(camera)
    const { theme, viewportRendering } = preferences.appearance.peek()
    applySceneOverlayTheme(sceneInfra, theme, viewportRendering)
    const initialZoom = controls.zoomInteractionRevision
    const resize = () => {
      resizeSceneCanvas(sceneInfra)
      // Fit the part to the pane until the user chooses their own pan or zoom.
      if (
        sceneInfra.localRenderer &&
        controls.zoomInteractionRevision === initialZoom &&
        container.clientWidth &&
        container.clientHeight
      ) {
        controls.zoomToFit({ padding: 0.1 }).catch(reportRejection)
      }
    }
    stopDensity = observeViewportDensity(resize)
    stopResize = observeResize([container], resize)
    sceneInfra.animate()
    resize()
    return {
      element,
      host,
      dispose,
      ready: controls.setCameraProjection(camera.cameraProjection),
    }
  } catch (error) {
    dispose()
    return error instanceof Error
      ? error
      : new Error('Unable to initialize the local viewport.')
  }
}

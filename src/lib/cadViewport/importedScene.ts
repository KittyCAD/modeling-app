import { computed, effect, signal } from '@preact/signals-core'
import { Group } from 'three'
import { CameraControls } from '@src/clientSideScene/CameraControls'
import type { ImportedRendererHost } from '@src/clientSideScene/localRenderer/host'
import { createViewControls } from '@src/lib/cadViewport/viewControls'
import { ConnectionManager } from '@src/lib/engineConnection/connectionManager'
import { createCameraInputApplier } from '@src/lib/kcl/scene/applyPreferences'
import { createScenePresentationPreferences } from '@src/lib/kcl/scene/presentationPreferences'
import { createSceneSelection } from '@src/lib/kcl/scene/selection'
import { sendQueryEntityTypeWithPointFromSceneClick } from '@src/lib/kcl/scene/picking'
import { attachSceneSelectionInput } from '@src/lib/kcl/scene/selectionAdapter'
import { Signal } from '@src/lib/signal'
import { reportRejection } from '@src/lib/trap'
import type { SettingsRegistryService } from '@src/registry/contracts/settings'

/** A local mesh viewport owns its camera, selection, and tool overlay.
 * Overlay coordinates are Z-up millimetres, matching the navigation camera. */
export function openImportedScene(
  canvas: HTMLCanvasElement,
  build: ImportedRendererHost['imported']['build'],
  settings: SettingsRegistryService,
  onPick: (id: string | undefined) => void
) {
  // CameraControls and the GPU picker share a local command handler. This
  // manager is never started, so no engine session or socket is created.
  const manager = new ConnectionManager({ settingsActor: settings.actor })
  const preferences = createScenePresentationPreferences(
    () => settings.current.value
  )
  const controls = new CameraControls(
    canvas,
    manager,
    () => settings.current.peek(),
    () => sceneInfra.localRenderer,
    () => canvas
  )
  const sceneInfra: ImportedRendererHost['sceneInfra'] = {
    camControls: controls,
    localRenderer: null,
    baseUnitChange: new Signal(),
    baseUnitMultiplier: 1,
  }
  controls.localCameraMode = true
  controls.resetLocalCameraToDefaultView()
  const applyInput = createCameraInputApplier(controls)
  const stopPreferences = effect(() => {
    const camera = preferences.camera.value
    controls.enableTouchControls = camera.enableTouchControls
    applyInput(camera)
    void controls
      .setCameraProjection(camera.cameraProjection)
      .catch(reportRejection)
  })
  const resize = () => {
    manager.streamDimensions = {
      width: canvas.clientWidth,
      height: canvas.clientHeight,
    }
    controls.onWindowResize()
  }
  const observer = new ResizeObserver(resize)
  observer.observe(canvas)
  resize()
  const ids = signal<string[]>([])
  const selection = createSceneSelection(
    {
      pick: (point) =>
        sendQueryEntityTypeWithPointFromSceneClick(point, canvas, manager),
      present: async (refs, _filter, isCurrent) => {
        if (!isCurrent()) return
        const ref = refs.at(-1)
        ids.value = ref?.type === 'face' ? [ref.face_id] : []
      },
    },
    ['face']
  )
  selection.setModel({ sceneId: Symbol(), executionId: Symbol() })
  const stopInput = attachSceneSelectionInput(canvas, controls, selection)
  let initial = true
  const stopPick = effect(() => {
    const hit = selection.displayed.value.at(-1)?.reference
    if (!initial) onPick(hit?.type === 'face' ? hit.face_id : undefined)
    initial = false
  })
  const overlay = new Group()
  overlay.rotation.x = -Math.PI / 2
  overlay.scale.setScalar(0.001)
  const revision = signal(0)
  const executing = signal(false)
  const localHost: ImportedRendererHost = {
    sceneInfra,
    commands: manager,
    settingsActor: settings.actor,
    executing,
    selectionFilter: computed(() => [...selection.filter.value]),
    imported: { build, overlay, revision, selection: ids },
  }
  const viewControls = createViewControls(sceneInfra, settings, preferences)
  return {
    localHost,
    preferences,
    viewControls,
    runtime: { executing },
    selection,
    overlay,
    redraw: () => revision.value++,
    dispose() {
      stopInput()
      stopPick()
      selection.dispose()
      observer.disconnect()
      stopPreferences()
      preferences.dispose()
      controls.dispose()
    },
  }
}

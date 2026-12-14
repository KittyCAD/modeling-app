import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { effect, signal, type ReadonlySignal } from '@preact/signals-core'
import { useSignals } from '@preact/signals-react/runtime'
import type { CameraViewState, EntityType } from '@kittycad/lib'
import { LocalWebGPUSceneView } from '@src/clientSideScene/localRenderer/LocalWebGPUSceneView'
import type {
  LocalRendererHost,
  LocalSavedModel,
} from '@src/clientSideScene/localRenderer/host'
import { SceneInfra } from '@src/clientSideScene/sceneInfra'
import { ConnectionManager } from '@src/lib/engineConnection/connectionManager'
import { readTextFile } from '@src/lib/fileSystem/readTextFile'
import type { ModelingSourceLocation } from '@src/lib/kcl/modeling/revealSource'
import {
  savedSceneSourceLocation,
  type SavedKclScene,
  type SavedKclSceneOpening,
} from '@src/lib/kcl/modeling/savedScene'
import { createCameraInputApplier } from '@src/lib/kcl/scene/applyPreferences'
import type { ScenePresentationPreferences } from '@src/lib/kcl/scene/presentationPreferences'
import {
  observeViewportDensity,
  resizeSceneCanvas,
} from '@src/lib/kcl/scene/viewport'
import { defaultSelectionFilter } from '@src/lib/selectionFilterUtils'
import { reportRejection } from '@src/lib/trap'
import { getThemeBackgroundColor } from '@src/lib/theme'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import type { FileOperationsRegistryService } from '@src/registry/contracts/fileOperations'
import type { SettingsRegistryService } from '@src/registry/contracts/settings'

const hiddenPlanes = { xy: false, xz: false, yz: false }
const defaultFilter = signal<EntityType[]>([...defaultSelectionFilter])

/** Display generated geometry through the local renderer before any engine session is opened. */
export function SavedKclViewport({
  model,
  opening,
  settings,
  preferences,
  wasm,
  files,
  waitingForLive = false,
  rememberCamera,
  revealSource,
  selectionFilter = defaultFilter,
}: {
  model: SavedKclScene
  opening: SavedKclSceneOpening
  settings: SettingsRegistryService
  preferences: ScenePresentationPreferences
  wasm: Promise<ModuleType>
  files: FileOperationsRegistryService
  waitingForLive?: boolean
  rememberCamera?: (view: CameraViewState) => void
  revealSource?: (location: ModelingSourceLocation) => Promise<void> | void
  selectionFilter?: ReadonlySignal<EntityType[]>
}) {
  useSignals()
  const viewport = useRef<HTMLDivElement>(null)
  const [host, setHost] = useState<LocalRendererHost>()
  const drawn = useRef(false)
  const selectedEntity = useRef<string | null>(null)
  const saved = useMemo<LocalSavedModel>(
    () => ({
      ...model,
      onFirstFrame: () => {
        drawn.current = true
        opening.firstFrame()
      },
      onFinished: opening.releasePreview,
      onSelect: (entityId) => {
        selectedEntity.current = entityId
      },
    }),
    [model, opening]
  )
  const rendererPreferences = preferences.localRenderer.value
  useLayoutEffect(() => {
    if (waitingForLive && drawn.current && host)
      rememberCamera?.(host.sceneInfra.camControls.snapshotCameraView())
  }, [waitingForLive, host, rememberCamera])

  const showSource = async () => {
    const entityId = selectedEntity.current
    if (!entityId || !revealSource || !opening.isCurrent()) return
    const location = savedSceneSourceLocation(
      model,
      entityId,
      opening.root,
      opening.entrypoint
    )
    if (!location) return
    const { path, range } = location
    const isCurrent = () =>
      opening.isCurrent() && selectedEntity.current === entityId
    const source = await readTextFile(files, path)
    if (isCurrent()) await revealSource({ path, range, source, isCurrent })
  }

  useEffect(() => {
    const element = viewport.current
    if (!element) return
    let sceneInfra: SceneInfra
    const commands = new ConnectionManager({ settingsActor: settings.actor })
    try {
      sceneInfra = new SceneInfra(commands, wasm, () => settings.current.peek())
    } catch (error) {
      console.warn('Could not initialize the saved scene viewport.', error)
      opening.fallBack()
      return
    }
    const { camControls, renderer } = sceneInfra
    camControls.localCameraMode = true
    camControls.resetLocalCameraToDefaultView()
    renderer.domElement.classList.add('absolute', 'inset-0', 'z-[2]')
    element.append(renderer.domElement)
    sceneInfra.animate()
    const resize = () => resizeSceneCanvas(sceneInfra)
    const sizeObserver = new ResizeObserver(resize)
    sizeObserver.observe(element)
    const stopDensity = observeViewportDensity(resize)
    resize()
    const applyInput = createCameraInputApplier(camControls)
    const stopCamera = effect(() => {
      const camera = preferences.camera.value
      camControls.enableTouchControls = camera.enableTouchControls
      applyInput(camera)
      camControls
        .setCameraProjection(camera.cameraProjection)
        .catch(reportRejection)
    })
    const stopAppearance = effect(() => {
      sceneInfra.baseUnit = preferences.defaultUnit.value
      sceneInfra.theme = preferences.appearance.value.theme
    })
    setHost({
      commands,
      sceneInfra,
      settingsActor: settings.actor,
      executionEvents: new EventTarget(),
      executing: signal(false),
      sceneGeneration: signal(null),
      currentSceneGeneration: () => null,
      selectionFilter,
      artifacts: () => model.artifacts,
      defaultView: () => ({}),
      defaultPlanes: () => null,
      hasErrors: () => false,
      exportModel: async () => [],
    })
    return () => {
      sizeObserver.disconnect()
      stopDensity()
      stopCamera()
      stopAppearance()
      sceneInfra.localRenderer?.dispose()
      sceneInfra.dispose()
      renderer.domElement.remove()
    }
  }, [model, opening, preferences, selectionFilter, settings, wasm])

  return (
    <div
      ref={viewport}
      className="absolute inset-0 z-[45]"
      style={{
        backgroundColor: getThemeBackgroundColor(rendererPreferences.theme),
      }}
      inert={waitingForLive}
      data-testid="saved-scene-viewport"
      role="presentation"
      onPointerMove={(event) => {
        if (
          event.pointerType === 'touch' ||
          event.target !== host?.sceneInfra.camControls.domElement
        )
          return
        host.sceneInfra.localRenderer
          ?.inspectSavedModel(event, true)
          .catch(reportRejection)
      }}
      onPointerUp={(event) => {
        if (
          event.button !== 0 ||
          event.target !== host?.sceneInfra.camControls.domElement
        )
          return
        host.sceneInfra.localRenderer
          ?.inspectSavedModel(event, false)
          .catch(reportRejection)
      }}
      onDoubleClick={(event) => {
        if (event.target !== host?.sceneInfra.camControls.domElement) return
        host.sceneInfra.localRenderer
          ?.inspectSavedModel(event, false)
          .then(showSource)
          .catch(reportRejection)
      }}
    >
      {host && (
        <LocalWebGPUSceneView
          host={host}
          theme={rendererPreferences.theme}
          viewportRendering={rendererPreferences.viewportRendering}
          enableSSAO={rendererPreferences.enableSSAO}
          shouldHighlightEdges={rendererPreferences.highlightEdges}
          fixedSizeGrid={rendererPreferences.fixedSizeGrid}
          backfaceColor={rendererPreferences.backfaceColor}
          pickingEnabled={!waitingForLive}
          savedModel={saved}
          defaultPlaneVisibility={hiddenPlanes}
          onRendererFailed={opening.releasePreview}
        />
      )}
    </div>
  )
}

import { computed, effect, signal } from '@preact/signals-core'
import { useSignals } from '@preact/signals-react/runtime'
import { useEffect, useRef, useState } from 'react'
import { LocalWebGPUSceneView } from '@src/clientSideScene/localRenderer/LocalWebGPUSceneView'
import type { LocalRendererHost } from '@src/clientSideScene/localRenderer/host'
import {
  entityReferenceKey,
  getEntityRefId,
} from '@src/lib/kcl/scene/entityReference'
import { SceneInfra } from '@src/clientSideScene/sceneInfra'
import { ConnectionManager } from '@src/lib/engineConnection/connectionManager'
import { createScenePresentationPreferences } from '@src/lib/kcl/scene/presentationPreferences'
import {
  attachLocalSceneViewport,
  createSceneElement,
} from '@src/lib/kcl/scene/scenePresentation'
import { createSceneSelection } from '@src/lib/kcl/scene/selection'
import {
  sceneSelectionAdapter,
  attachSceneSelectionInput,
} from '@src/lib/kcl/scene/selectionAdapter'
import { SceneExecutionEvents } from '@src/lib/kcl/scene/execution'
import { observeViewportSize } from '@src/lib/kcl/scene/viewport'
import { defaultSelectionFilter } from '@src/lib/selectionFilterUtils'
import type { SettingsRegistryService } from '@src/registry/contracts/settings'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import type { executeWithOpenCascade } from '@src/lib/openCascade/execute'
import { reportRejection } from '@src/lib/trap'

type Result = Exclude<Awaited<ReturnType<typeof executeWithOpenCascade>>, Error>

function mount(
  container: HTMLElement,
  settings: SettingsRegistryService,
  wasm: Promise<ModuleType>,
  initial: Result
) {
  const current = signal(initial)
  const generation = signal(1)
  const executing = signal(false)
  const events = new EventTarget()
  // The manager dispatches selection commands to LocalRenderer. Its network transport is never started.
  const manager = new ConnectionManager({ settingsActor: settings.actor })
  const sceneInfra = new SceneInfra(manager, wasm, () =>
    settings.current.peek()
  )
  const canvas = sceneInfra.renderer.domElement
  const selection = createSceneSelection(
    sceneSelectionAdapter(manager, canvas),
    defaultSelectionFilter
  )
  const stopInput = attachSceneSelectionInput(
    canvas,
    sceneInfra.camControls,
    selection
  )
  const prefs = createScenePresentationPreferences(() => settings.current.value)
  let initialFrame = true
  // The local renderer asks for select_get after a click or Escape. This view's
  // selection controller owns the references for the in-process engine.
  const host: LocalRendererHost = {
    executing,
    executionEvents: events,
    sceneGeneration: generation,
    currentSceneGeneration: () => generation.peek(),
    selectionFilter: computed(() => [...selection.filter.value]),
    commands: {
      pendingCommands: manager.pendingCommands,
      setLocalSelectionCommandHandler: (handler) =>
        manager.setLocalSelectionCommandHandler(handler),
      sendSceneCommand: async (request) => {
        if (
          request.type === 'modeling_cmd_req' &&
          request.cmd.type === 'query_entity_type'
        ) {
          const reference = current
            .peek()
            .edgeReferences.get(request.cmd.entity_id)
          if (reference)
            return {
              success: true,
              request_id: request.cmd_id,
              resp: {
                type: 'modeling',
                data: {
                  modeling_response: {
                    type: 'query_entity_type',
                    data: { reference },
                  },
                },
              },
            }
        }
        if (
          request.type === 'modeling_cmd_req' &&
          request.cmd.type === 'select_get'
        ) {
          const entity_ids = selection.displayed
            .peek()
            .flatMap(
              ({ reference }) =>
                (reference.type === 'edge'
                  ? current.peek().edgeIds.get(entityReferenceKey(reference)!)
                  : getEntityRefId(reference)) ?? []
            )
          return {
            success: true,
            request_id: request.cmd_id,
            resp: {
              type: 'modeling',
              data: {
                modeling_response: { type: 'select_get', data: { entity_ids } },
              },
            },
          }
        }
        return manager.sendSceneCommand(request)
      },
    },
    sceneInfra,
    settingsActor: settings.actor,
    artifacts: () => current.peek().state.artifactGraph,
    defaultView: () => current.peek().state.namedViews?.batch.defaultView ?? {},
    defaultPlanes: () => current.peek().state.defaultPlanes,
    hasErrors: () => false,
    exportModel: async () => [
      { name: 'model.glb', contents: current.peek().glb },
    ],
    claimInitialCameraFrame: () => {
      const pending = initialFrame
      initialFrame = false
      return pending
    },
  }
  const element = createSceneElement()
  container.append(element)
  let closed = false
  const viewport = attachLocalSceneViewport(
    element,
    host,
    async (size) => {
      manager.streamDimensions = size
    },
    prefs,
    () => closed
  )
  const resize = () =>
    void viewport
      .resize({ width: element.clientWidth, height: element.clientHeight })
      .catch(reportRejection)
  const stopSize = observeViewportSize(element, resize)
  resize()
  const stopPreferences = effect(() => {
    void prefs.camera.value
    void prefs.appearance.value
    sceneInfra.baseUnit = prefs.defaultUnit.value
    void viewport.applySettings().catch(reportRejection)
  })
  sceneInfra.animate()
  const sceneId = Symbol()
  selection.setModel({ sceneId, executionId: Symbol() })
  return {
    host,
    prefs,
    selection,
    update(next: Result) {
      if (current.peek() === next) return
      executing.value = true
      selection.invalidate()
      current.value = next
      generation.value++
      selection.setModel({ sceneId, executionId: Symbol() })
      executing.value = false
      events.dispatchEvent(
        new CustomEvent(SceneExecutionEvents.ExecutionDone, {
          detail: { successful: true, isInterrupted: false, hasErrors: false },
        })
      )
    },
    dispose() {
      closed = true
      stopSize()
      stopPreferences()
      stopInput()
      selection.dispose()
      viewport.dispose()
      prefs.dispose()
      sceneInfra.localRenderer?.dispose()
      sceneInfra.localRenderer = null
      sceneInfra.dispose()
      element.remove()
    },
  }
}

export function SolidViewport({
  result,
  wasm,
  settings,
}: {
  result: Result
  wasm: Promise<ModuleType>
  settings: SettingsRegistryService
}) {
  useSignals()
  const element = useRef<HTMLDivElement>(null)
  const initial = useRef(result)
  const [scene, setScene] = useState<ReturnType<typeof mount>>()
  const [error, setError] = useState<string>()
  useEffect(() => {
    if (!element.current) return
    try {
      const view = mount(element.current, settings, wasm, initial.current)
      setScene(view)
      return () => view.dispose()
    } catch (cause) {
      setError(String(cause))
    }
  }, [wasm, settings])
  useEffect(() => scene?.update(result), [scene, result])
  const prefs = scene?.prefs.localRenderer.value
  return (
    <>
      <div className="absolute inset-0" ref={element} />
      {error && <p role="alert">{error}</p>}
      {scene && prefs && (
        <LocalWebGPUSceneView
          host={scene.host}
          {...prefs}
          shouldHighlightEdges={prefs.highlightEdges}
          pickingEnabled={scene.selection.pickingEnabled.value}
          defaultPlaneVisibility={{ xy: false, yz: false, xz: false }}
        />
      )}
    </>
  )
}

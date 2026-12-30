import { modelingToolAccess } from '@src/lib/kcl/modeling/preview'
import { sketchHistory } from '@src/lib/kcl/registry/checkpoints'
import { geometryTools } from '@src/lib/kcl/registry/geometryTools'
import { createAreaTools } from '@src/lib/editors/tools/tools'
import { fileTools } from '@src/lib/kcl/registry/fileTools'
import { createScenePresentationPreferences } from '@src/lib/kcl/scene/presentationPreferences'
import { createActiveSelection } from '@src/lib/kcl/modeling/selection'
import { createModelingInteractions } from '@src/lib/kcl/modeling/interactions'
import { createTestSettings } from '@src/lib/kcl/testFixtures'
import type { ScenePresentation } from '@src/lib/kcl/scene/connection'
import { signal, computed, effect } from '@preact/signals-core'
import { createEditorDocument } from '@src/lib/editors/document'
import { createExecutor } from '@src/lib/executors/executor'
import type { ModelingViewRuntime as ModelingViewContext } from '@src/lib/kcl/registry/contract'
import type { KclSession } from '@src/lib/kcl/modeling/session'
import type { KclSceneResource } from '@src/lib/kcl/scene/open'
import { defaultModelingStatusItems } from '@src/lib/kcl/modeling/statusItems'
import { createSceneSelection } from '@src/lib/kcl/scene/selection'
import { createTestKclScene } from '@src/lib/kcl/testFixtures'
import { testFileOperations } from '@src/lib/fileSystem/testScheduler'
import { createMeasurementToolService } from '@src/registry/extensions/engineScene/measurementToolService'
import { createPhysicalAnalysisService } from '@src/registry/extensions/engineScene/physicalAnalysis/physicalAnalysisService'
import { vi } from 'vitest'

/** Real document/executor state with complete scene contracts; no native model or transport is opened. */
export function modelingTestContext(
  presentation: ScenePresentation = 'streamed'
) {
  const readOnly = signal(false)
  const document = createEditorDocument(
    '@settings(kclVersion = 3.0)\nanswer = 42',
    () => !readOnly.peek()
  )
  const editor = {
    ...document.document,
    get state() {
      return document.document.state
    },
    id: Symbol('editor'),
    classification: signal(undefined),
    src: signal<string | undefined>('/main.kcl'),
    readOnly,
  }
  sketchHistory.capability.setup({
    editor,
    onDispose: (cleanup) =>
      editor.signal.addEventListener('abort', cleanup, { once: true }),
  })
  const execution = createExecutor(editor, signal([]), () => {})
  const selection = createSceneSelection(
    {
      pick: async ({ clientX }) => ({
        reference: { type: 'region', region_id: String(clientX) },
      }),
      present: async () => {},
    },
    ['region']
  )
  selection.setModel({ sceneId: Symbol(), executionId: Symbol() })
  const settings = createTestSettings()
  const preferences = createScenePresentationPreferences(
    () => settings.current.value
  )
  const base = createTestKclScene(presentation, { selection, preferences })
  const resource = {
    ...base,
    commands: {
      ...base.commands,
      sendSceneCommand: vi.fn<KclSceneResource['commands']['sendSceneCommand']>(
        async () => null
      ),
    },
  }
  resource.runtime.executionRevision.value = 1
  resource.runtime.executionElapsedMs.value = 25
  const session = {
    element: globalThis.document.createElement('div'),
    resource: signal<KclSceneResource | undefined>(resource),
    state: signal<KclSession['state']['value']>({ type: 'ready' }),
    isParked: () => false,
    restoreViewportFocus: vi.fn(),
    replaceScene: vi.fn(),
    reconnect: vi.fn(),
    execute: vi.fn<KclSession['execute']>(
      async () => new Error('No native runtime in this fixture')
    ),
    attach: (container: HTMLElement) => {
      container.append(resource.element)
      return () => resource.element.remove()
    },
    dispose: vi.fn(),
  } satisfies KclSession
  const areaState = signal<
    ModelingViewContext['viewExecution']['state']['value']
  >({
    revision: undefined,
    error: undefined,
    running: false,
    stale: false,
    result: resource.runtime.state.peek(),
  })
  const preview = signal(false)
  const config = signal<unknown>(undefined)
  const { previewTools, previewOnly } = modelingToolAccess(preview, config)
  const areaId = Symbol('modeling')
  const catalog = fileTools(() => context.wasm)
  const context: ModelingViewContext = {
    preview,
    tools: createAreaTools(
      {
        tools: signal([
          ...catalog.tools,
          ...geometryTools.map((item) => item.tool),
        ]),
        refactorings: signal([
          ...catalog.refactorings,
          ...geometryTools.map((item) => item.refactoring),
        ]),
      },
      {
        area: 'kcl.modeling',
        areaId,
        previewOnly,
        editor,
        selection: computed(() => context.selection.items.value),
        execution: computed(
          () => session.resource.value?.selection.model.value
        ),
        afterEdit: () => context.render(),
      }
    ),
    settings,
    behavior: { presentation: signal(undefined), error: signal(undefined) },
    get behaviorError() {
      return context.behavior.error
    },
    selection: createActiveSelection(
      () => context.interactions.active.value?.selection
    ),
    interactions: createModelingInteractions(() => context, signal([])),
    executor: execution.executor,
    session,
    attachScene: session.attach,
    viewExecution: {
      state: areaState,
      cancelPending: vi.fn(() => false),
      run: vi.fn(),
      refresh: vi.fn(),
      dispose: vi.fn(),
    },
    render: vi.fn(async () => {}),
    cameraShortcuts: signal({}),
    attachCameraViewport: () => () => {},
    wasm: new Promise(() => {}),
    fileOperations: testFileOperations,
    measurement: createMeasurementToolService(),
    physicalAnalysis: createPhysicalAnalysisService(),
    statusItems: signal(defaultModelingStatusItems),
  }
  const defaultInteraction = {
    id: 'kcl.modeling',
    selection: {
      items: computed(() =>
        selection.displayed.value.map((value) => ({
          kind: 'model' as const,
          value,
        }))
      ),
      canClear: computed(
        () =>
          selection.displayed.value.length > 0 && selection.pickingEnabled.value
      ),
      clear: () => selection.clear(),
    },
    defaultPlanes: signal({ xy: false, xz: false, yz: false }),
  }
  const stopContext = effect(() => {
    context.interactions.observe(
      session.resource.value ? defaultInteraction : undefined
    )
  })
  return {
    context,
    config,
    previewTools,
    preview,
    resource,
    editor,
    areaState,
    dispose: () => {
      context.tools.dispose()
      stopContext()
      preferences.dispose()
      context.interactions.dispose()
      context.measurement.close()
      context.physicalAnalysis.close()
      selection.dispose()
      execution.dispose()
      document.dispose()
    },
  }
}

export function modelingBehaviorTestContext(context: ModelingViewContext) {
  return {
    editor: context.executor.editor,
    preview: context.preview,
    tools: context.tools,
    view: {
      id: context.tools.areaId,
      editor: context.executor.editor,
      element: signal<HTMLElement | undefined>(),
      codeView: signal<undefined>(),
    },
    scene: context.session.resource,
    execution: context.viewExecution.state,
    sourceRunning: computed(() => context.executor.output.value.running),
    settings: context.settings,
    wasm: context.wasm,
    render: () => context.render(),
    interactions: context.interactions,
  }
}

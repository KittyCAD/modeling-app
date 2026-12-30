import { sketchToolsFacet } from '@src/lib/kcl/registry/contract'
import { builtInSketchTools } from '@src/lib/kcl/registry/sketchTools'
import { createAreaTools } from '@src/lib/editors/tools/tools'
import { geometryTools } from '@src/lib/kcl/registry/geometryTools'
import {
  editorTools,
  editorRefactorings,
  toolInputs,
} from '@src/lib/editors/tools/registry/contract'
import { fileToolContributions } from '@src/lib/kcl/registry/fileTools'
import type { ReadonlySignal } from '@preact/signals-core'
import type { FileDiagnostic } from '@src/lib/editorProblems/registry/contract'
import {
  createLiveEditorGeometry,
  createReadOnlyGeometry,
} from '@src/lib/kcl/execution/editorGeometry'
import {
  kclGeometryExtension,
  kclPreviewCache,
} from '@src/lib/kcl/registry/geometry'
import { sceneFactory } from '@src/lib/kcl/registry/scene'
import {
  type SceneSource,
  sceneSourcesFacet,
} from '@src/lib/viewer/registry/contract'
import { withScenePreview } from '@src/lib/viewer/registry/inspection'
import { observe } from '@src/registry/inputs'
import { lazy } from 'react'

const EmptyViewer = lazy(async () => ({
  default: (await import('@src/lib/kcl/EmptyViewer')).EmptyViewer,
}))

import { kcl } from '@kittycad/codemirror-lang-kcl'
import { computed, effect, signal } from '@preact/signals-core'
import { editorKclHighlight } from '@src/editor/plugins/theme'
import { observations as authInputs } from '@src/lib/auth/registry/contract'
import { isAdoptedCloudSource } from '@src/lib/cloudProjects/next/session'
import { diagnosticSources } from '@src/lib/editorProblems/registry/contract'
import { defineEditorArea } from '@src/lib/editors/areas'
import {
  codeEditorsExtensionFacet,
  type EditorAreaGroup,
  type EditorAreaHost,
  observations as editorInputs,
  editorLanguagesFacet,
  editorTabIndicatorsFacet,
  workspaceAreasFacet,
} from '@src/lib/editors/registry/contract'
import {
  executorCapabilityFacet,
  observations as executorInputs,
} from '@src/lib/executors/registry/contract'
import { modelingCorrespondenceEndpoint } from '@src/lib/kcl/correspondence/modelEndpoint'
import correspondenceExtension from '@src/lib/kcl/correspondence/registry'
import { createDebugArea } from '@src/lib/kcl/debug/editorView'
import { defineDrawingsArea } from '@src/lib/kcl/drawings/registry'
import { executionDiagnostics } from '@src/lib/kcl/execution/diagnostics'
import { createKclExecution } from '@src/lib/kcl/execution/executor'
import { readKclFileExtensions } from '@src/lib/kcl/execution/nativeInputs'
import { createBodiesArea } from '@src/lib/kcl/featureTree/bodiesEditorView'
import { createFeatureTreeArea } from '@src/lib/kcl/featureTree/editorView'
import { observeFeatureTreeExecution } from '@src/lib/kcl/featureTree/modelingExecution'
import { createModelingBehavior } from '@src/lib/kcl/modeling/behavior'
import { createModelingInteractions } from '@src/lib/kcl/modeling/interactions'
import { KclScene } from '@src/lib/kcl/modeling/KclScene'
import {
  modelingPreview,
  modelingToolAccess,
} from '@src/lib/kcl/modeling/preview'
import { createModelingSourceNavigation } from '@src/lib/kcl/modeling/revealSource'
import { createStaleModelIndicator } from '@src/lib/kcl/modeling/StaleIndicator'
import { createActiveSelection } from '@src/lib/kcl/modeling/selection'
import { defaultModelingStatusItems } from '@src/lib/kcl/modeling/statusItems'
import { createModelingNamedViews } from '@src/lib/kcl/namedViews/modelingSession'
import { namedViewsArea } from '@src/lib/kcl/namedViews/registry'
import { cameraCommands } from '@src/lib/kcl/registry/cameraCommands'
import {
  editorGeometryService,
  type ModelingViewContext,
  type ModelingViewRuntime,
  observations as modelingInput,
  modelingInteractionViewsFacet,
  modelingStatusItemsFacet,
  modelingViewContextsService,
} from '@src/lib/kcl/registry/contract'
import { kclLanguageServer } from '@src/lib/kcl/registry/languageServer'
import { createVerticalAssembly } from '@src/lib/kcl/registry/assemblyArea'
import { assemblyPane } from '@src/lib/kcl/registry/assemblyPane'
import { createLogsView } from '@src/lib/kcl/registry/logs'
import { machineBehaviorExtension } from '@src/lib/kcl/registry/machineBehavior'
import { modelingViewActions } from '@src/lib/kcl/registry/projectMenu'
import { renderCommands } from '@src/lib/kcl/registry/renderCommands'
import { defineVariablesArea } from '@src/lib/kcl/registry/variables'
import { createSceneHandoffs } from '@src/lib/kcl/scene/connectionHandoff'
import {
  kclExecutionSettingsExtension,
  kclExecutionSettingsFactory,
} from '@src/lib/kcl/scene/executionSettingsRegistry'
import {
  type ProjectThumbnailState,
  trackProjectThumbnail,
} from '@src/lib/kcl/scene/projectThumbnail'
import { streamedSketchPresentation } from '@src/lib/kcl/sketch/streamPresentation'
import { markdownMessageElement } from '@src/lib/markdown'
import {
  type OpenProjectSession,
  observations as projectsInput,
} from '@src/lib/projectSession/next/contract'
import { withUserFeature } from '@src/lib/projectSession/next/feature'
import projectSourcesExtension from '@src/lib/projectSession/registry/sources'
import { observations as storageInput } from '@src/lib/projectSession/storage'
import { getResolvedTheme, Themes } from '@src/lib/theme'
import { isErr, reportRejection } from '@src/lib/trap'
import { workspaceVisibilityService } from '@src/lib/workspaces/registry/visibility'
import { observations as filesInput } from '@src/registry/contracts/fileOperations'
import { observations as settingsInputs } from '@src/registry/contracts/settings'
import { observations as wasmInputs } from '@src/registry/contracts/wasm'
import { TOOLBAR_COMMAND_IDS } from '@src/registry/extensions/commands/toolbarCommandIds'
import { createMeasurementToolService } from '@src/registry/extensions/engineScene/measurementToolService'
import { createPhysicalAnalysisService } from '@src/registry/extensions/engineScene/physicalAnalysis/physicalAnalysisService'
import { observeService } from '@src/registry/inputs'
import { contribute, factory, provide } from 'plankton'

/**
 * Contributes KCL Code syntax, execution, and a Modeling mode for KCL documents.
 * Views lease the editor's shared executor for source snapshots, and separately
 * own their connection, native context, and camera through their mode contexts.
 */
export const kclEditorsExtension = factory({
  key: 'kcl',
  dependencies: {
    toolInputs,
    correspondence: correspondenceExtension,
    namedViews: namedViewsArea,
    modelExportActions: modelingViewActions,
    openScene: sceneFactory,
    sceneSources: observe(sceneSourcesFacet),
    camera: cameraCommands,
    render: renderCommands,
    bindGeometry: kclGeometryExtension,
    previewCache: kclPreviewCache,
    nativeSettings: kclExecutionSettingsFactory,
    sources: projectSourcesExtension,
    projectsInput,
    storageInput,
    settingsInput: settingsInputs,
    auth: authInputs,
    wasmInput: wasmInputs,
    executorsInput: executorInputs,
    editorsInput: editorInputs,
    visibility: observeService(workspaceVisibilityService),
    filesInput,
    modelingInput,
  },
  create: ({
    toolInputs,
    correspondence,
    namedViews,
    modelExportActions,
    openScene,
    sceneSources,
    camera,
    render,
    bindGeometry,
    previewCache,
    nativeSettings,
    sources,
    projectsInput,
    storageInput,
    settingsInput,
    auth,
    wasmInput,
    executorsInput,
    editorsInput,
    visibility,
    filesInput,
    modelingInput,
  }) => {
    const handoffs = createSceneHandoffs()
    const thumbnails = new WeakMap<OpenProjectSession, ProjectThumbnailState>()
    const freshness = createStaleModelIndicator(
      (instance) =>
        editorsInput.editorsService.current.value?.areaState(instance).value
          .selected?.id === 'kcl.modeling'
    )
    const getWasm = () =>
      wasmInput.wasmPromiseFacet.value ??
      Promise.reject(new Error('Missing WASM promise registry value.'))
    const execution = createKclExecution((contents, context) => {
      const extensions = readKclFileExtensions(getWasm())
      const captured = sources.capture({
        document: { src: context.src || undefined, contents },
        unnamedPath: 'main.kcl',
        signal: context.signal,
        include: async (path) =>
          (await extensions).some((extension) =>
            path.toLowerCase().endsWith(extension)
          ),
      })
      return Promise.all([captured, extensions]).then(([snapshot]) => snapshot)
    }, sources.revision)
    const vertical = createVerticalAssembly({
      previewCache,
      attachRender: render.attach,
      getProjects: () => projectsInput.projectSessionService.current.value,
      sources,
      getFiles: () => filesInput.fileOperationsService.required(),
      getWasm,
      nativeSettings,
      getExecutors: () => executorsInput.executorsService.required(),
      getSettings: () => settingsInput.settingsService.required(),
      getToken: () => auth.authService.current.value?.token.peek(),
    })
    const readTheme = () =>
      getResolvedTheme(
        settingsInput.settingsService.current.value?.current.value.app.theme
          .currentSignal.value ?? Themes.System
      )
    const showDebugPanel = () =>
      settingsInput.settingsService.current.value?.current.value.debug.showPanel
        .currentSignal.value ?? false
    const logs = createLogsView(readTheme, showDebugPanel)
    const variablesView = defineVariablesArea({
      capability: execution.capability,
      enabled: showDebugPanel,
      getExecutors: () => executorsInput.executorsService.required(),
      getWasm: () => wasmInput.wasmPromiseFacet.value,
      nativeSettings,
      readTheme,
    })
    const acquireGeometry = createReadOnlyGeometry({
      bind: bindGeometry,
      capability: execution.capability,
      getExecutors: () => executorsInput.executorsService.required(),
      getSettings: () => settingsInput.settingsService.current.value,
      getWasm: () => wasmInput.wasmPromiseFacet.value,
      getToken: () => auth.authService.current.value?.token.value,
      nativeSettings,
      attachRender: render.attach,
    })
    const drawingsView = defineDrawingsArea(acquireGeometry)
    function openModeling(instance: EditorAreaGroup) {
      const editors = editorsInput.editorsService.required()
      const result = editors.selectArea(instance.id, 'kcl.modeling')
      if (isErr(result)) {
        reportRejection(result)
      } else {
        editors.revealArea(instance.id, 'kcl.modeling')
      }
    }
    const bodies = createBodiesArea()
    const featureTree = createFeatureTreeArea(
      openModeling,
      computed(() => visibility.current.value?.isOpen('kcl.modeling') ?? false),
      (instance) =>
        editorsInput.editorsService.current.value?.areaTarget(
          instance.id,
          'kcl.modeling'
        ) ?? instance
    )
    const debug = createDebugArea(showDebugPanel, openModeling)
    const contexts = signal<ReadonlyMap<EditorAreaGroup, ModelingViewContext>>(
      new Map()
    )
    // A file can run in Modeling or a standalone 3D View. Multiple placements
    // share a document but each owns the lifetime of its native results.
    const scenes = signal<
      readonly {
        group: EditorAreaGroup
        diagnostics: ReadonlySignal<readonly FileDiagnostic[]>
      }[]
    >([])
    function openKclView(host: EditorAreaHost) {
      const scene = openScene(host, execution.capability)
      if (isErr(scene)) {
        return scene
      }
      const entry = {
        group: host.instance,
        diagnostics: computed(() =>
          executionDiagnostics(
            scene.viewExecution.state.value,
            host.editor.contents.value
          )
        ),
      }
      scenes.value = [...scenes.peek(), entry]
      host.onDispose(() => {
        scenes.value = scenes.peek().filter((item) => item !== entry)
      })
      return scene
    }
    const readDiagnostics = (group: EditorAreaGroup) =>
      scenes.value.flatMap((scene): readonly FileDiagnostic[] => {
        if (scene.group.editor === group.editor) {
          return scene.diagnostics.value
        }
        const editor = group.editor
        const editors = editorsInput.editorsService.current.value
        const opening = editors?.openingFor(editor)
        if (!opening || editors?.openingFor(scene.group.editor) !== opening) {
          return []
        }
        const path = editor.src.value
        return scene.diagnostics.value.flatMap(
          ({ origin, message, severity }) =>
            origin &&
            origin.path === path &&
            origin.doc.toString() === editor.contents.value
              ? [{ from: origin.from, to: origin.to, message, severity }]
              : []
        )
      })
    const modelingView = defineEditorArea((host) => {
      const { editor, instance, onDispose } = host
      const behaviorProvider = modelingInput.modelingBehaviorService.required()
      const scene = openKclView(host)
      if (isErr(scene)) {
        return scene
      }
      const { executor, settings, session, viewExecution } = scene
      const opening = editorsInput.editorsService.current
        .peek()
        ?.openingFor(editor)
      if (opening) {
        const thumbnail = thumbnails.get(opening) ?? {}
        thumbnails.set(opening, thumbnail)
        onDispose(
          effect(() => {
            const scene = session.resource.value
            if (!scene) {
              return
            }
            return trackProjectThumbnail(
              scene,
              () => opening.project.peek(),
              () => ({
                path: editor.src.peek(),
                code: editor.contents.peek(),
                adopted: isAdoptedCloudSource(editor),
              }),
              filesInput.fileOperationsService.required(),
              (root) => {
                for (const resolve of storageInput.projectStorageProvidersFacet
                  .value) {
                  const storage = resolve(root)
                  if (storage) {
                    return storage
                  }
                }
              },
              thumbnail
            )
          })
        )
      }
      onDispose(
        logs.track(
          editor,
          computed(() => session.resource.value?.runtime)
        )
      )
      onDispose(freshness.track(instance, viewExecution.state))
      const measurement = createMeasurementToolService()
      const physicalAnalysis = createPhysicalAnalysisService()
      onDispose(() => {
        measurement.close()
        physicalAnalysis.close()
      })
      const requestRender = () => executor.run(execution.capability)
      onDispose(render.attach(editor, requestRender))
      const fileOperations = filesInput.fileOperationsService.required()
      const revealSource = createModelingSourceNavigation({
        editor,
        editors: editorsInput.editorsService.required(),
        projects: projectsInput.projectSessionService.current.peek(),
        files: fileOperations,
        onDispose,
      })
      let behavior: ReturnType<typeof createModelingBehavior>
      const selection = createActiveSelection(
        () => context.interactions.active.value?.selection
      )
      const preview = modelingPreview(host, () => selection.clear())
      const { previewTools, previewOnly } = modelingToolAccess(
        preview,
        host.config
      )
      const tools = createAreaTools(toolInputs, {
        previewOnly,
        area: 'kcl.modeling',
        areaId: instance.id,
        editor,
        selection: selection.items,
        reveal(selection) {
          const code = instance.codeView.peek()
          if (code?.state.doc.eq(editor.state.doc))
            code.dispatch({ selection, scrollIntoView: true })
          session.restoreViewportFocus()
        },
        afterEdit: requestRender,
        execution: computed(() => {
          const scene = session.resource.value
          const state = viewExecution.state.value
          if (
            state.running ||
            state.stale ||
            scene?.runtime.executing.value ||
            scene?.runtime.failed.value
          )
            return null
          return scene?.selection.model.value
        }),
      })
      onDispose(tools.dispose)
      const context: ModelingViewRuntime = {
        preview,
        tools,
        settings,
        get behavior() {
          return behavior
        },
        get behaviorError() {
          return behavior.error
        },
        selection,
        interactions: createModelingInteractions(
          () => context,
          modelingInput.modelingInteractionViewsFacet
        ),
        executor,
        session,
        attachScene: (container, lifetime) => {
          const detach = session.attach(
            container,
            lifetime && handoffs.forPresentation(lifetime)
          )
          const unregister = correspondence.registerModel(
            modelingCorrespondenceEndpoint(instance.id, context)
          )
          if (unregister instanceof Error) {
            reportRejection(unregister)
            return detach
          }
          return () => {
            unregister()
            detach()
          }
        },
        viewExecution,
        render: requestRender,
        attachCameraViewport: camera.attach,
        cameraShortcuts: camera.shortcuts,
        get wasm() {
          return getWasm()
        },
        fileOperations,
        measurement,
        physicalAnalysis,
        statusItems: modelingInput.modelingStatusItemsFacet,
        get importFile() {
          return behavior.presentation.value?.importFile
        },
        get document() {
          return behavior.document
        },
      }
      behavior = createModelingBehavior(
        {
          editor,
          view: instance,
          preview: context.preview,
          tools,
          sketchTools: modelingInput.sketchTools,
          previewTools,
          scene: session.resource,
          isSceneParked: session.isParked,
          sourceRunning: computed(
            () => executor.result(execution.capability).value.running
          ),
          settings,
          get wasm() {
            return getWasm()
          },
          render: requestRender,
          revealSource,
          interactions: context.interactions,
        },
        behaviorProvider
      )
      onDispose(modelExportActions.attach(instance, behavior))
      onDispose(() => {
        behavior.dispose().catch(reportRejection)
      })
      const featureExecution = observeFeatureTreeExecution({
        editor,
        scene: session.resource,
        execution: viewExecution.state,
      })
      onDispose(featureExecution.dispose)
      onDispose(
        featureTree.attach(instance, {
          execution: featureExecution.state,
          fileOperations: context.fileOperations,
          revealSource,
          activateCommands: computed(
            () => behavior.presentation.value?.activateCommands
          ),
          tree: computed(() => behavior.presentation.value?.FeatureTree),
        })
      )
      onDispose(
        bodies.attach(
          instance,
          computed(() => behavior.presentation.value?.Bodies)
        )
      )
      const views = createModelingNamedViews({
        resource: session.resource,
        execution: viewExecution.state,
        sketchOpen: () =>
          context.interactions.active.value?.id === 'kcl.sketch',
        settingsActor: settings.actor,
      })
      onDispose(views.dispose)
      onDispose(namedViews.attach(instance, { views, behavior }))
      onDispose(debug.attach(instance, behavior))
      const stopRecovery = effect(() => {
        const state = context.session.state.value
        if (
          state.type === 'preparing' ||
          state.type === 'connecting' ||
          state.type === 'error'
        ) {
          behavior.closeDialog()
          context.interactions.exit().catch(reportRejection)
          context.interactions.error.value = undefined
        }
      })
      onDispose(stopRecovery)
      onDispose(context.interactions.dispose)
      contexts.value = new Map(contexts.peek()).set(instance, context)
      onDispose(() => {
        const next = new Map(contexts.peek())
        if (next.get(instance) === context) {
          next.delete(instance)
        }
        contexts.value = next
      })

      return context
    })({
      id: 'kcl.modeling',
      Unbound: EmptyViewer,
      zookeeper: {
        placement: 'right',
        state(group) {
          const view = group && contexts.value.get(group)
          if (!view) {
            return
          }
          return {
            interaction: view.interactions.active.peek()?.id,
            preview: view.preview?.peek(),
            sketchTool: view.document?.peek()?.sketchTool?.(),
            selected: view.selection.items.peek().length,
            measuring: view.measurement.isOpen.peek(),
            analyzing: view.physicalAnalysis.isOpen.peek(),
          }
        },
        actions: [
          {
            id: 'sketchToolbar',
            label: 'Used the sketch toolbar',
            description:
              'Use explicit intent to start, edit, or select a sketch tool in place, including on Home. Pass a tool followed by an optional sketch variable name, e.g. "cornerRectangle sketch001". Omit the name for the current or only sketch. Available commands: start, edit, ' +
              Object.keys(TOOLBAR_COMMAND_IDS.sketchSolve).join(', ') +
              '. Spline requires experimental tools.',
            explicitOnly: true,
            ready(group) {
              const view = group && contexts.value.get(group)
              return !!view?.document?.value || !!view?.behaviorError.value
            },
            run(group, value, isCurrent) {
              const view = group && contexts.peek().get(group)
              const model = view?.document?.peek()
              if (!model?.sketchToolbar) {
                return new Error('Sketch editing is unavailable in this view.')
              }
              const [tool, name, extra] = value.trim().split(/\s+/)
              if (!tool || extra) {
                return new Error(
                  'Provide a toolbar tool and optionally a sketch name.'
                )
              }
              return model.sketchToolbar(tool, name, isCurrent)
            },
          },
          {
            id: 'measure',
            label: 'Opened Measure',
            description: 'Show the measurement tool for the current geometry.',
            run(group) {
              const view = group && contexts.peek().get(group)
              const scene = view?.session.resource.peek()
              if (
                !scene ||
                !view ||
                scene.runtime.executing.peek() ||
                view.interactions.active.peek()?.id !== 'kcl.modeling' ||
                !scene.selection.model.peek()
              ) {
                return new Error('Wait for the model to finish loading.')
              }
              view.measurement.open()
            },
          },
        ],
      },
      label: 'Modeling',
      icon: 'model',
      independentSurface: true,
      focusPriority: 100,
      matches: ({ languageId }) => languageId === 'kcl',
      priority: 1000,
      Component: KclScene,
    })
    const modeling = withScenePreview(modelingView, sceneSources)
    const sceneSource: SceneSource = {
      id: 'kcl',
      matches: ({ languageId }) => languageId === 'kcl',
      open: openKclView,
    }
    return {
      dispose: handoffs.dispose,
      items: [
        ...builtInSketchTools.map((tool) =>
          contribute(sketchToolsFacet, () => tool)
        ),
        ...fileToolContributions(getWasm),
        ...geometryTools.map(({ tool, refactoring }) => [
          contribute(editorTools, () => tool),
          contribute(editorRefactorings, () => refactoring),
        ]),
        provide(modelingViewContextsService, contexts),
        provide(
          editorGeometryService,
          createLiveEditorGeometry(acquireGeometry, execution.capability)
        ),
        contribute(diagnosticSources, () => ({
          kind: 'execution' as const,
          read: (group) =>
            readDiagnostics(group).map((item) => ({
              ...item,
              renderMessage: () => markdownMessageElement(item.message),
            })),
        })),
        contribute(editorTabIndicatorsFacet, () => freshness.indicator),
        contribute(
          modelingInteractionViewsFacet,
          () => streamedSketchPresentation
        ),
        contribute(executorCapabilityFacet, () => execution.capability),
        contribute(sceneSourcesFacet, () => sceneSource),
        contribute(workspaceAreasFacet, () => modeling),
        contribute(workspaceAreasFacet, () => namedViews.contribution),
        contribute(workspaceAreasFacet, () => debug.contribution),
        contribute(workspaceAreasFacet, () => variablesView),
        contribute(workspaceAreasFacet, () => logs.view),
        contribute(executorCapabilityFacet, () => vertical.capability),
        contribute(workspaceAreasFacet, () => vertical.view),
        ...assemblyPane(previewCache),
        withUserFeature(
          contribute(workspaceAreasFacet, () => drawingsView),
          'drawings'
        ),
        contribute(workspaceAreasFacet, () => featureTree.view),
        contribute(workspaceAreasFacet, () => bodies.view),
        contribute(editorLanguagesFacet, () => ({
          id: 'kcl',
          matches: '.kcl' as const,
        })),

        contribute(codeEditorsExtensionFacet, () => ({
          id: 'editors.kcl',
          matches: ({ languageId }) => languageId === 'kcl',
          extensions: () => [kcl(), editorKclHighlight],
        })),
      ],
    }
  },
})

export default [
  kclExecutionSettingsExtension,
  [
    kclEditorsExtension,
    kclLanguageServer,
    machineBehaviorExtension,
    ...defaultModelingStatusItems.map((item) =>
      contribute(modelingStatusItemsFacet, () => item)
    ),
  ],
]

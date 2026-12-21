import { selectCommand } from '@src/lib/commandUtils'
import { observations as commandsInput } from '@src/registry/contracts/commands'
import { selectionBindingsExtension } from '@src/lib/kcl/registry/selectionBindings'
import { sketchHistory } from '@src/lib/kcl/registry/checkpoints'
import { sketchToolsFacet } from '@src/lib/kcl/registry/contract'
import { builtInSketchTools } from '@src/lib/kcl/registry/sketchTools'
import { createAreaTools } from '@src/lib/editorTools/tools'
import { geometryTools } from '@src/lib/kcl/registry/geometryTools'
import {
  editorTools,
  editorRefactorings,
  toolInputs,
} from '@src/lib/editorTools/registry/contract'
import { fileToolContributions } from '@src/lib/kcl/registry/fileTools'
import {
  trackProjectThumbnail,
  type ProjectThumbnailState,
} from '@src/lib/kcl/scene/projectThumbnail'
import { observations as storageInput } from '@src/lib/projectSession/storage'
import { isAdoptedCloudSource } from '@src/lib/cloudProjects/next/session'
import { kclLanguageServer } from '@src/lib/kcl/registry/languageServer'
import correspondenceExtension from '@src/lib/kcl/correspondence/registry'
import { modelingCorrespondenceEndpoint } from '@src/lib/kcl/correspondence/modelEndpoint'
import { createModelingNamedViews } from '@src/lib/kcl/namedViews/modelingSession'
import { namedViewsArea } from '@src/lib/kcl/namedViews/registry'
import { TOOLBAR_COMMAND_IDS } from '@src/registry/extensions/commands/toolbarCommandIds'
import { createDebugArea } from '@src/lib/kcl/debug/editorView'
import {
  modelingViewContextsService,
  type ModelingViewContext,
} from '@src/lib/kcl/registry/contract'
import { createStaleModelIndicator } from '@src/lib/kcl/modeling/StaleIndicator'
import { createActiveSelection } from '@src/lib/kcl/modeling/selection'
import { createModelingInteractions } from '@src/lib/kcl/modeling/interactions'
import { createModelingSourceNavigation } from '@src/lib/kcl/modeling/revealSource'
import {
  observations as projectsInput,
  type OpenProjectSession,
} from '@src/lib/projectSession/next/contract'
import { createBodiesArea } from '@src/lib/kcl/featureTree/bodiesEditorView'
import { createFeatureTreeArea } from '@src/lib/kcl/featureTree/editorView'
import { observeFeatureTreeExecution } from '@src/lib/kcl/featureTree/modelingExecution'
import { createModelingBehavior } from '@src/lib/kcl/modeling/behavior'
import { machineBehaviorExtension } from '@src/lib/kcl/registry/machineBehavior'
import { modelingViewActions } from '@src/lib/kcl/registry/projectMenu'
import { streamedSketchPresentation } from '@src/lib/kcl/sketch/streamPresentation'
import {
  modelingInteractionViewsFacet,
  type ModelingViewRuntime,
} from '@src/lib/kcl/registry/contract'
import {
  observations as modelingInput,
  modelingStatusItemsFacet,
} from '@src/lib/kcl/registry/contract'
import { observations as filesInput } from '@src/registry/contracts/fileOperations'
import { defaultModelingStatusItems } from '@src/lib/kcl/modeling/statusItems'
import { createMeasurementToolService } from '@src/registry/extensions/engineScene/measurementToolService'
import { createPhysicalAnalysisService } from '@src/registry/extensions/engineScene/physicalAnalysis/physicalAnalysisService'
import { cameraCommands } from '@src/lib/kcl/registry/cameraCommands'
import { renderCommands } from '@src/lib/kcl/registry/renderCommands'
import { acquireKclExecutionPolicy } from '@src/lib/kcl/modeling/executionPolicy'
import { getAutomaticallyRenderEnabledFromSettings } from '@src/lib/automaticRendering'
import {
  kclExecutionSettingsExtension,
  kclExecutionSettingsFactory,
} from '@src/lib/kcl/scene/executionSettingsRegistry'
import { kcl } from '@kittycad/codemirror-lang-kcl'
import { factory, contribute, provide } from 'plankton'
import {
  signal,
  effect,
  untracked,
  batch,
  computed,
} from '@preact/signals-core'
import {
  KCLError,
  KclParseFailure,
  kclErrorsToDiagnostics,
} from '@src/lang/errors'
import { markdownMessageElement } from '@src/lib/markdown'
import { publishDiagnostics } from '@src/lib/editors/diagnostics'
import { editorKclHighlight } from '@src/editor/plugins/theme'
import {
  type EditorAreaGroup,
  editorCapabilityFacet,
  codeEditorsExtensionFacet,
  editorLanguagesFacet,
  workspaceAreasFacet,
  editorTabIndicatorsFacet,
  observations as editorInputs,
} from '@src/lib/editors/registry/contract'
import { defineEditorArea } from '@src/lib/editors/areas'
import {
  executorCapabilityFacet,
  observations as executorInputs,
} from '@src/lib/executors/registry/contract'
import {
  createKclViewExecution,
  type KclViewExecution,
} from '@src/lib/kcl/modeling/viewExecution'
import { createKclExecution } from '@src/lib/kcl/execution/executor'
import { createLogsView } from '@src/lib/kcl/registry/logs'
import { defineDrawingsArea } from '@src/lib/kcl/drawings/registry'
import { defineVariablesArea } from '@src/lib/kcl/registry/variables'
import { KclScene } from '@src/lib/kcl/modeling/KclScene'
import { openKclScene } from '@src/lib/kcl/scene/open'
import { createSceneHandoffs } from '@src/lib/kcl/scene/connectionHandoff'
import { createKclSession } from '@src/lib/kcl/modeling/session'
import { createScenePresentationPreferences } from '@src/lib/kcl/scene/presentationPreferences'
import projectSourcesExtension from '@src/lib/projectSession/registry/sources'
import { withUserFeature } from '@src/lib/projectSession/next/feature'
import { isErr, reportRejection } from '@src/lib/trap'
import { ClientErrorCode, reportClientError } from '@src/lib/clientErrors'
import { SceneDisconnected } from '@src/lib/kcl/scene/recovery'
import { uuidv4 } from '@src/lib/utils'
import { observations as authInputs } from '@src/lib/auth/registry/contract'
import { observations as settingsInputs } from '@src/registry/contracts/settings'
import { observations as wasmInputs } from '@src/registry/contracts/wasm'
import {
  readKclFileExtensions,
  readKclVersion,
} from '@src/lib/kcl/execution/nativeInputs'
import type { ScenePresentation } from '@src/lib/kcl/scene/connection'
import { getResolvedTheme, Themes } from '@src/lib/theme'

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
    camera: cameraCommands,
    render: renderCommands,
    nativeSettings: kclExecutionSettingsFactory,
    sources: projectSourcesExtension,
    projectsInput,
    storageInput,
    settingsInput: settingsInputs,
    auth: authInputs,
    wasmInput: wasmInputs,
    executorsInput: executorInputs,
    editorsInput: editorInputs,
    filesInput,
    modelingInput,
    commandsInput,
  },
  create: ({
    toolInputs,
    correspondence,
    namedViews,
    modelExportActions,
    camera,
    render,
    nativeSettings,
    sources,
    projectsInput,
    storageInput,
    settingsInput,
    auth,
    wasmInput,
    executorsInput,
    editorsInput,
    filesInput,
    modelingInput,
    commandsInput,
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
    const drawingsView = defineDrawingsArea({
      capability: execution.capability,
      getExecutors: () => executorsInput.executorsService.required(),
      getSettings: () => settingsInput.settingsService.required(),
      getWasm,
      getToken: () => auth.authService.current.value?.token.peek(),
      nativeSettings,
      attachRender: render.attach,
    })
    function openModeling(instance: EditorAreaGroup) {
      const editors = editorsInput.editorsService.required()
      const result = editors.selectArea(instance.id, 'kcl.modeling')
      if (isErr(result)) reportRejection(result)
    }
    const bodies = createBodiesArea()
    const featureTree = createFeatureTreeArea(openModeling, (name) => {
      // Opening the palette makes the visible Modeling scene's commands available.
      const commands = commandsInput.commandSystemService.required()
      commands.send({ type: 'Open' })
      selectCommand(commands, { groupId: 'code', name })
    })
    const debug = createDebugArea(showDebugPanel, openModeling)
    const contexts = signal<ReadonlyMap<EditorAreaGroup, ModelingViewContext>>(
      new Map()
    )
    const modelingView = defineEditorArea(({ editor, instance, onDispose }) => {
      const behaviorProvider = modelingInput.modelingBehaviorService.required()
      const executors = executorsInput.executorsService.required()
      const lease = executors.acquireExecutor(editor)
      if (isErr(lease)) return lease
      onDispose(lease.release)
      const { executor } = lease
      const settings = settingsInput.settingsService.required()
      const preferences = createScenePresentationPreferences(
        () => settings.current.value
      )
      onDispose(preferences.dispose)
      const choosePresentation = (): ScenePresentation =>
        settings.current.value.modeling.useLocalRenderer.currentSignal.value
          ? 'local'
          : 'streamed'
      const presentation = signal(untracked(choosePresentation))
      const settingsRevision = nativeSettings.revision(
        () => presentation.value === 'local'
      )
      const viewId = uuidv4()
      let viewExecution: KclViewExecution | undefined
      const session = createKclSession(
        async (size, signal, onDisconnect, connectionPolicy) => {
          const wasm = getWasm()
          const renderer = presentation.peek()
          const version = await readKclVersion(
            executor.result(execution.capability).peek().requested?.contents ??
              executor.editor.contents.peek(),
            wasm
          )
          if (signal.aborted)
            return new Error('The KCL scene closed while opening')
          return openKclScene({
            wasm,
            settings,
            nativeSettings,
            preferences,
            token: auth.authService.current.value?.token.peek(),
            presentation: renderer,
            kclVersion: isErr(version) ? undefined : version,
            size,
            signal,
            connectionPolicy,
            onDisconnect: (error) => {
              if (
                !(
                  error instanceof SceneDisconnected &&
                  error.details.reconnectRequested === true
                )
              )
                void reportClientError({
                  code: ClientErrorCode.EngineDisconnect,
                  message: error.message,
                  dedupeKey: `kcl-scene:${viewId}:${error.message}`,
                  extra: {
                    ...(error instanceof SceneDisconnected
                      ? error.details
                      : {}),
                    source: 'KclScene',
                    kclSourceLength: executor.editor.contents.peek().length,
                    viewId,
                    currentFileName: executor.editor.src.peek(),
                    renderer,
                  },
                })
              onDisconnect(error)
            },
          })
        },
        () =>
          viewExecution?.refresh(
            getAutomaticallyRenderEnabledFromSettings(settings.current.peek())
          ),
        () =>
          viewExecution?.state.peek().running ?? executor.output.peek().running
      )
      onDispose(session.dispose)
      const opening = editorsInput.editorsService.current
        .peek()
        ?.openingFor(editor)
      if (opening) {
        const thumbnail = thumbnails.get(opening) ?? {}
        thumbnails.set(opening, thumbnail)
        onDispose(
          effect(() => {
            const scene = session.resource.value
            if (!scene) return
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
                  if (storage) return storage
                }
              },
              thumbnail
            )
          })
        )
      }
      viewExecution = createKclViewExecution(
        executor,
        execution.capability,
        session,
        () => settingsRevision.value,
        () => nativeSettings.configuration.peek()
      )
      onDispose(viewExecution.dispose)
      // Source capture can be debounced or wait for imports. Interrupt stale
      // engine work as soon as the shared editor changes.
      onDispose(
        editor.subscribe((update) => {
          if (update.docChanged) session.resource.peek()?.runtime.interrupt()
        })
      )
      onDispose(
        logs.track(
          editor,
          computed(() => session.resource.value?.runtime)
        )
      )
      onDispose(freshness.track(instance, viewExecution.state))
      onDispose(
        acquireKclExecutionPolicy(
          executor,
          execution.capability,
          viewExecution,
          () =>
            getAutomaticallyRenderEnabledFromSettings(settings.current.value, {
              reactive: true,
            }),
          () => settingsRevision.value
        )
      )
      // A new Promise can represent the same module during startup. Only a
      // replacement module invalidates the scene's native context.
      let sceneWasm = wasmInput.wasmPromiseFacet.peek()
      onDispose(
        effect(() => {
          const wasm = wasmInput.wasmPromiseFacet.value
          if (!wasm || sceneWasm === wasm) return
          let active = true
          void Promise.all([sceneWasm, wasm])
            .then(([previous, next]) => {
              if (!active) return
              sceneWasm = wasm
              if (previous !== next) session.replaceScene()
            })
            .catch(reportRejection)
          return () => {
            active = false
          }
        })
      )
      onDispose(
        effect(() => {
          const renderer = choosePresentation()
          untracked(() => {
            if (presentation.peek() === renderer) return
            // Publish the renderer and replace the attempt before native execution
            // observes the new revision. All views still lease the same executor.
            batch(() => {
              presentation.value = renderer
              session.replaceScene()
            })
          })
        })
      )
      const measurement = createMeasurementToolService()
      const physicalAnalysis = createPhysicalAnalysisService()
      onDispose(() => {
        measurement.close()
        physicalAnalysis.close()
      })
      const requestRender = () => executor.run(execution.capability)
      onDispose(render.attach(editor, requestRender))
      let behavior: ReturnType<typeof createModelingBehavior>
      const selection = createActiveSelection(
        () => context.interactions.active.value?.selection
      )
      const preview = signal(false)
      const tools = createAreaTools(toolInputs, {
        previewOnly: preview,
        area: 'kcl.modeling',
        areaId: instance.id,
        editor,
        selection: selection.items,
        reveal(selection) {
          const code = instance.codeView.peek()
          if (code?.state.doc.eq(editor.state.doc))
            code.dispatch({ selection, scrollIntoView: true })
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
        fileOperations: filesInput.fileOperationsService.required(),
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
      const revealSource = createModelingSourceNavigation({
        editor,
        editors: editorsInput.editorsService.required(),
        projects: projectsInput.projectSessionService.current.peek(),
        files: context.fileOperations,
        onDispose,
      })
      behavior = createModelingBehavior(
        {
          editor,
          view: instance,
          preview: context.preview,
          tools,
          sketchTools: modelingInput.sketchTools,
          scene: session.resource,
          isSceneParked: session.isParked,
          sourceRunning: computed(() => executor.output.value.running),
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
        if (next.get(instance) === context) next.delete(instance)
        contexts.value = next
      })

      return context
    })({
      id: 'kcl.modeling',
      zookeeper: {
        placement: 'right',
        state(group) {
          const view = group && contexts.value.get(group)
          if (!view) return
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
              if (!model?.sketchToolbar)
                return new Error('Sketch editing is unavailable in this view.')
              const [tool, name, extra] = value.trim().split(/\s+/)
              if (!tool || extra)
                return new Error(
                  'Provide a toolbar tool and optionally a sketch name.'
                )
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
              )
                return new Error('Wait for the model to finish loading.')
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
        contribute(editorTabIndicatorsFacet, () => freshness.indicator),
        contribute(
          modelingInteractionViewsFacet,
          () => streamedSketchPresentation
        ),
        contribute(executorCapabilityFacet, () => execution.capability),
        contribute(workspaceAreasFacet, () => modelingView),
        contribute(workspaceAreasFacet, () => namedViews.contribution),
        contribute(workspaceAreasFacet, () => debug.contribution),
        contribute(workspaceAreasFacet, () => variablesView),
        contribute(workspaceAreasFacet, () => logs.view),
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

        contribute(editorCapabilityFacet, () => sketchHistory.capability),
        contribute(codeEditorsExtensionFacet, () => ({
          id: 'editors.kcl',
          matches: ({ languageId }) => languageId === 'kcl',
          extensions: ({ instance, editor, view, onDispose }) => {
            onDispose(
              effect(() => {
                const output =
                  contexts.value.get(instance)?.viewExecution.state.value
                const sources = output?.failedSources
                const bytes = sources?.files.get(sources.src)
                const code = editor.contents.value
                const error =
                  bytes &&
                  !output?.running &&
                  new TextDecoder().decode(bytes) === code
                    ? output?.error
                    : undefined
                const diagnostics =
                  error instanceof KCLError
                    ? kclErrorsToDiagnostics([error], code)
                    : error instanceof KclParseFailure
                      ? error.diagnostics
                      : []
                let active = true
                queueMicrotask(() => {
                  if (active && view.state.doc.toString() === code)
                    publishDiagnostics(
                      view,
                      'execution',
                      diagnostics.map((item) => ({
                        ...item,
                        renderMessage: () =>
                          markdownMessageElement(item.message),
                      }))
                    )
                })
                return () => {
                  active = false
                }
              })
            )
            return [kcl(), editorKclHighlight]
          },
        })),
      ],
    }
  },
})

export default [
  selectionBindingsExtension,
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

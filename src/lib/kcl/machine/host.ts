import {
  computed,
  effect,
  type ReadonlySignal,
  signal,
  untracked,
} from '@preact/signals-core'
import type { SceneGraphDelta } from '@rust/kcl-lib/bindings/FrontendApi'
import { KCLError } from '@src/lang/errors'
import { mockExecAstAndReportErrors } from '@src/lang/modelingWorkflows'
import { deleteOperation } from '@src/lang/modifyAst/deleteSelection'
import { getSketchVariableNameFromNodePath } from '@src/lang/queryAst'
import { getArtifactFromRange } from '@src/lang/std/artifactGraph'
import { execStateFromRust, ROOT_MODULE_ID } from '@src/lang/wasm'
import { getAutomaticallyRenderEnabledFromSettings } from '@src/lib/automaticRendering'
import {
  type ModelingCommandSchema,
  modelingCommandConfig,
} from '@src/lib/commandBarConfigs/modelingCommandConfig'
import { modelingStdLibCommandSummary } from '@src/lib/commandBarConfigs/modelingCommandStdLib'
import { createNamedViewsCommand } from '@src/lib/commandBarConfigs/namedViewsConfig'
import type { ContextualCommandsService } from '@src/lib/commands/contextual'
import { defineCommand } from '@src/lib/commands/defineCommand'
import { defineCommandSet } from '@src/lib/commands/defineCommandSet'
import {
  deferOperation,
  type PreparedOperation,
} from '@src/lib/commands/operation'
import { commandKey, isModelingDialogCommand } from '@src/lib/commandUtils'
import {
  DEFAULT_DEFAULT_LENGTH_UNIT,
  EXPERIMENTAL_POINT_AND_CLICK_FLAG,
} from '@src/lib/constants'
import { isDesktop } from '@src/lib/isDesktop'
import { bindSketchReplay } from '@src/lib/kcl/execution/checkpointReplay'
import type { ExecuteCode } from '@src/lib/kcl/execution/results'
import {
  commandResults,
  readModelingResults,
} from '@src/lib/kcl/execution/results'
import { codeCursor, sketchAtCursor } from '@src/lib/kcl/machine/codeSketch'
import { createModelingCommandFocus } from '@src/lib/kcl/machine/commandFocus'
import { dialogInputs } from '@src/lib/kcl/machine/dialogPicking'
import { modelingDialogTarget } from '@src/lib/kcl/machine/dialogTarget'
import { createModelingDocumentAdapter } from '@src/lib/kcl/machine/document'
import { bindMachinePicking } from '@src/lib/kcl/machine/picking'
import {
  captureModelingSelection,
  restoreModelingSelection,
} from '@src/lib/kcl/machine/retainedSelection'
import {
  toolbarActions,
  toolbarInputs,
  toolbarMode,
} from '@src/lib/kcl/machine/toolbar'
import { treeActions } from '@src/lib/kcl/machine/treeActions'
import type { ModelingBehaviorContext } from '@src/lib/kcl/modeling/behavior'
import type { ModelingCommands } from '@src/lib/kcl/modeling/controller'
import { geometryInputs } from '@src/lib/kcl/modeling/editCommands'
import { createExperimentalFeaturesCommand } from '@src/lib/kcl/modeling/experimentalFeaturesCommand'
import type { InteractionInputs } from '@src/lib/kcl/modeling/inputs'
import type { ModelingController } from '@src/lib/kcl/modeling/interaction'
import type { ModelingInteractionSession } from '@src/lib/kcl/modeling/interactions'
import type {
  ModelExportAction,
  ModelExportTarget,
} from '@src/lib/kcl/modeling/modelExportActions'
import { exportSource } from '@src/lib/kcl/modeling/outputCommands'
import { createActiveSelection } from '@src/lib/kcl/modeling/selection'
import {
  selectionInputs,
  selectionSource,
} from '@src/lib/kcl/modeling/selectionChange'
import { createModelingSession } from '@src/lib/kcl/modeling/sessionController'
import { sketchInputs } from '@src/lib/kcl/modeling/sketchLifecycle'
import { bindModelingSource, editSource } from '@src/lib/kcl/modeling/source'
import { setViewExperimentalFeatures } from '@src/lib/kcl/modeling/viewCommands'
import { isGeometrySubmission } from '@src/lib/kcl/registry/geometryTools'
import { bindEngineConnectionSubscriptions } from '@src/lib/kcl/scene/modelingMachineSubscriptions'
import { hasMachineInput, type KclSceneResource } from '@src/lib/kcl/scene/open'
import { planeVisibility } from '@src/lib/kcl/scene/planes'
import { sketchResults, sketchSource } from '@src/lib/kcl/sketch/document'
import { GeometryRequest, geometryToolId } from '@src/lib/kcl/tools/geometry'
import {
  createKclImportCommand,
  createParameterCommand,
  editParameterCommand,
} from '@src/lib/kclCommands'
import type { MachineManager } from '@src/lib/MachineManager'
import type { FileEntry } from '@src/lib/project'
import { resetCameraForProjection } from '@src/lib/resetCameraPosition'
import { createRustContext } from '@src/lib/rustContext'
import { defaultSelectionFilter } from '@src/lib/selectionFilterUtils'
import { trackSelectionModifiers } from '@src/lib/selectionModifiers'
import {
  buildToolbarConfig,
  type ToolbarItemCallbackProps,
  toolbarModeNameToKeymapScope,
} from '@src/lib/toolbar'
import { isErr, reportRejection } from '@src/lib/trap'
import { isArray } from '@src/lib/utils'
import { cleanupSketchSolveGroup } from '@src/machines/sketchSolve/sketchSolveImpl'
import type {
  UserFeaturesService,
  UserFeaturesSettleService,
} from '@src/machines/userFeaturesMachine'
import type { CommandSystemService } from '@src/registry/contracts/commands'
import { MODE_MODELING_COMMAND_SCOPE } from '@src/registry/contracts/commands'
import type { FileOperationsRegistryService } from '@src/registry/contracts/fileOperations'
import type {
  KeymapScope,
  KeymapTree,
  ReadClickBindings,
} from '@src/registry/contracts/keymap'
import { createAppCommands } from '@src/registry/extensions/commands/appCommands'
import {
  createToolbarCommands,
  TOOLBAR_COMMAND_IDS,
} from '@src/registry/extensions/commands/toolbarCommands'
import { Effect } from 'effect'

interface Dependencies {
  commands: CommandSystemService
  contextualCommands: ContextualCommandsService
  selectionKeymap?: ReadClickBindings
  keymapTree: ReadonlySignal<KeymapTree>
  keymapScopes: ReadonlySignal<readonly KeymapScope[]>
  fileOperations: FileOperationsRegistryService
  userFeatures: UserFeaturesService & UserFeaturesSettleService
  machineManager: MachineManager
  project: InteractionInputs['project']
  projectContents?: () => FileEntry | undefined
  refreshSketchSource?: () => Promise<void>
  projectLifetime?: AbortSignal
  canExportSolidWorks?: () => boolean
}

/**
 * Let a Modeling view edit its already executed model.
 * Machine-produced edits and executions retain this owner. Source changes from
 * elsewhere or execution-setting changes retire it before a full runtime execution;
 * reconnecting or switching renderers also replaces it. Retirement stops document
 * publication and finishes sketch cleanup before releasing the borrowed native model.
 */
export async function openMachineModelingOwner(
  context: ModelingBehaviorContext,
  scene: KclSceneResource,
  deps: Dependencies,
  invalidate: () => Promise<void>
) {
  if (!hasMachineInput(scene))
    return new Error('The scene has no modeling machine inputs')
  const wasm = await context.wasm
  const ast = scene.runtime.ast.peek()
  const snapshot = scene.runtime.sources.peek()
  const source = snapshot?.files.get(snapshot.src)
  const documentSnapshot = context.editor.state.doc
  if (
    !ast ||
    !snapshot ||
    !source ||
    context.editor.signal.aborted ||
    documentSnapshot.toString() !== new TextDecoder().decode(source) ||
    context.scene.peek() !== scene
  )
    return new Error('The executed model changed before its machine opened')
  const lease = scene.runtime.borrowModel(invalidate)
  if (isErr(lease)) return lease
  const rollback: Array<() => void> = [lease.release]
  let published = false
  try {
    const manager = scene.machineInput.manager
    const commands = deps.commands
    const rust = createRustContext(
      context.wasm,
      manager,
      context.settings.actor,
      0,
      async () => {
        if (!deps.refreshSketchSource) return
        const before = context.editor.state.doc
        await deps.refreshSketchSource()
        if (document.deferred)
          return Promise.reject(
            new Error('Finish editing KCL before adding sketch geometry.')
          )
        if (before !== context.editor.state.doc)
          await model.flushPendingEditorExecution()
      },
      scene.runtime.nativeContextHost
    )
    rollback.push(() => rust.destroy())
    const document = createModelingDocumentAdapter(
      context.editor,
      lease.source,
      (text) => {
        if (actor.editsSketchSource.peek()) {
          // The view updates sketch geometry in place and
          // detects removal. A full scene execution would first exit the tool.
          return lease.editSketchSource(text)
        }
        void invalidate().catch(reportRejection)
      }
    )
    rollback.push(document.dispose)
    let closed = false
    const rebuild = async (): Promise<void> => {
      const live = () =>
        !closed &&
        !context.editor.signal.aborted &&
        context.scene.peek() === scene
      const state = await lease.rebuild(live)
      const program = scene.runtime.ast.peek()
      if (!state || !program || !live()) return
      syncUnits()
      await rust.adoptExecutedProject(
        state.defaultPlanes,
        state.engineSceneGeneration
      )
    }
    const entities = scene.sceneInfra.acquireSketchEntities()
    rollback.push(entities.dispose)
    const results = readModelingResults(
      snapshot.src,
      document.code,
      scene.runtime,
      computed(() => scene.runtime.ast.value ?? ast)
    )
    function programFor(code: string) {
      if (
        closed ||
        document.deferred ||
        context.editor.contents.peek() !== code
      )
        return null
      return scene.runtime.ast.peek()
    }
    const sketchExecuted = (successful: boolean) => {
      if (!closed)
        lease.completed({
          successful,
          hasErrors: !successful,
          isInterrupted: false,
        })
    }
    const executeCode: ExecuteCode = async (
      code = document.code.peek(),
      options = {}
    ) => {
      if (!programFor(code)) return
      try {
        await rebuild()
        results.errorsSignal.value = []
      } catch (error) {
        if (!(error instanceof KCLError)) return Promise.reject(error)
        results.errorsSignal.value = [error]
        return
      }
      if (programFor(code)) await options.frameScene?.()
    }
    const replay = bindSketchReplay(
      document,
      (): ModelingController | undefined => model.controller,
      rust,
      programFor,
      sketchExecuted
    )
    const editing = bindModelingSource(
      document,
      replay.transactions,
      context.wasm,
      executeCode,
      results.diagnosticsSignal,
      () => context.view.codeView.peek()
    )
    const model = Object.assign(results, {
      controller: undefined as ModelingController | undefined,
      project: deps.project,
      wasmInstancePromise: context.wasm,
      commandBar: commands,
      engineCommandManager: manager,
      rustContext: rust,
      sceneInfra: scene.sceneInfra,
      sceneEntitiesManager: entities,
      source: editing,
      executeCode,
      sketchExecuted,
      flushPendingEditorExecution: replay.flush,
      ...planeVisibility(rust, manager),
      selectionFilter: signal(defaultSelectionFilter),
      isShiftDown: false,
    })
    const stopModifiers = trackSelectionModifiers((value) => {
      model.isShiftDown = value
    })
    rollback.push(stopModifiers)
    function syncUnits() {
      model.sceneInfra.baseUnit =
        scene.runtime.fileSettings.peek().defaultLengthUnit ||
        DEFAULT_DEFAULT_LENGTH_UNIT
    }
    syncUnits()
    await rust.adoptExecutedProject(
      scene.runtime.state.peek().defaultPlanes,
      scene.runtime.state.peek().engineSceneGeneration
    )
    if (
      context.editor.signal.aborted ||
      deps.projectLifetime?.aborted === true ||
      context.editor.state.doc !== documentSnapshot ||
      context.scene.peek() !== scene
    )
      return new Error('The document changed while its machine was opening')
    const edit = {
      rustContext: rust,
      wasmInstancePromise: context.wasm,
      executeCode,
      source: editSource(editing),
    }
    const fields = dialogInputs(model)
    const selectionEditor = Object.assign(selectionInputs(model), {
      source: selectionSource(editing),
    })
    const dialogInputsForView = {
      fields,
      results: commandResults(results),
      wasmInstance: wasm,
      machineManager: deps.machineManager,
      canExportSolidWorks: deps.canExportSolidWorks,
      store: {
        cameraProjection:
          context.settings.current.peek().modeling.cameraProjection,
        defaultUnit: context.settings.current.peek().modeling.defaultUnit,
      },
    }
    const reviewInputs = {
      geometry: Object.assign(geometryInputs(model), edit),
      engineCommandManager: manager,
      rustContext: rust,
    }
    const actor = createModelingSession(
      {
        ...dialogInputsForView,
        sketchDocument: Object.assign(sketchResults(results), {
          source: sketchSource(editing),
          wasmInstancePromise: context.wasm,
          syncSketchSolveOutcome: (text: string, delta: SceneGraphDelta) =>
            lease.publish(text, execStateFromRust(delta.exec_outcome)),
        }),
        output: Object.assign(exportSource(model), {
          fileOperations: deps.fileOperations,
        }),
        selectionKeymap: deps.selectionKeymap,
        sketchTools: context.sketchTools,
        isSceneCurrent: () => context.scene.peek() === scene,
        rebuildAfterSketch: rebuild,
        geometry: reviewInputs.geometry,
        sketchModel: Object.assign(sketchInputs(model), edit),
        selectionEditor,
        engineCommandManager: manager,
        rustContext: rust,
        machineManager: deps.machineManager,
        isCommandOpen: () => !(commands.phase.peek() === 'Closed'),
        projectRef: {
          get current() {
            return deps.project.peek()
          },
        },
      },
      {},
      (error) =>
        context.interactions.reportError(
          isErr(error) ? error : new Error(String(error))
        )
    )
    const dialogTarget = modelingDialogTarget(actor, dialogInputsForView)
    const preview = computed(
      () => !!context.preview?.value && actor.interaction.value === 'modeling'
    )
    const activeDialog = computed(() => {
      const command = commands.selectedCommand.value
      return command?.target === dialogTarget &&
        isModelingDialogCommand(command)
        ? command
        : undefined
    })
    const picking = bindMachinePicking({
      scene,
      model,
      actor,
      rustContext: rust,
      wasmInstance: wasm,
      selectionKeymap: deps.selectionKeymap,
      dialogOpen: computed(() => !!activeDialog.value),
      readOnly: context.editor.readOnly,
      preview,
      isInputBlocked: () => closed,
    })
    rollback.push(picking.release, picking.stopInput)
    model.controller = {
      selection: actor.selection,
      idle: actor.idle,
      sketching: actor.sketching,
      sketch: actor.sketch,
      activeTool: actor.activeTool,
      send: actor.send,
      input: picking.send,
    }
    rollback.push(() => {
      model.controller = undefined
      actor.stop()
    })
    const stopCamera = actor.sketch.subscribe((sketch) => {
      if (sketch) scene.localHost?.claimInitialCameraFrame?.()
    })
    rollback.push(stopCamera)
    const stopTheme = scene.sceneInfra.themeChange.add(() => {
      actor.sketch.peek()?.refreshScale()
    })
    rollback.push(stopTheme)
    const stopGrid = effect(() => {
      if (!actor.sketching.value) return
      const { modeling } = context.settings.current.value
      void modeling.showSketchGrid.currentSignal.value
      void modeling.fixedSizeGrid.currentSignal.value
      void modeling.majorGridSpacing.currentSignal.value
      void modeling.minorGridsPerMajor.currentSignal.value
      untracked(() => entities.updateSketchGrid())
    })
    rollback.push(stopGrid)
    actor.start()
    // The scene executed before this session could observe the empty graph.
    if (model.artifactGraph.size === 0)
      actor.send({ type: 'Artifact graph emptied' })
    const stopEngine = bindEngineConnectionSubscriptions({
      context: {
        engineCommandManager: manager,
        selectionEditor,
        rustContext: rust,
        wasmInstance: wasm,
      },
      send: (event) => actor.send(event),
      pickingPlane: actor.pickingPlane,
      sketching: actor.sketching,
      visibility: actor.visibility,
      acceptsPick: () => !scene.selection.internalPicking.peek(),
      subscribeToPointQueries: picking.subscribeToPointQueries,
    })
    rollback.push(() => stopEngine?.())
    const commandTarget = {
      get controller() {
        return model.controller
      },
      source: editing,
      hasEditsSinceLastExecutionSignal:
        results.hasEditsSinceLastExecutionSignal,
      executeCode,
      resetView: () =>
        resetCameraForProjection(
          scene.sceneInfra,
          context.settings.get().modeling.cameraProjection.current
        ),
      toggleSnapToGrid: () =>
        context.settings.send({
          type: 'set.modeling.snapToGrid',
          data: {
            level: 'project',
            value: !context.settings.get().modeling.snapToGrid.current,
          },
        }),
      automaticallyRenderEnabled: () =>
        getAutomaticallyRenderEnabledFromSettings(context.settings.get()),
    }
    const commonCommands = computed(() => [
      ...createToolbarCommands(
        () => model,
        () => deps.userFeatures,
        context.sketchTools?.value
      ),
      ...createAppCommands(
        () => commandTarget,
        undefined,
        picking.sketch.selectAll,
        scene.presentation === 'local' ? picking.modeling.selectAll : undefined
      ),
    ])
    const {
      Export: _export,
      Make: _make,
      ...editingCommands
    } = modelingCommandConfig
    const machineApiEnabled = computed(
      () => context.settings.current.value.app.machineApi.currentSignal.value
    )
    function modelingDisabledReason() {
      if (
        closed ||
        context.editor.signal.aborted ||
        deps.projectLifetime?.aborted
      )
        return 'This Modeling view has closed.'
      if (context.scene.value !== scene)
        return 'Wait for the Modeling view to finish loading.'
      if (!scene.isConnected())
        return 'Connect the Modeling view to the engine.'
      if (
        context.sourceRunning.value ||
        scene.runtime.executing.value ||
        model.isExecutingSignal.value
      )
        return 'Wait for the model to finish running.'
    }
    function exportDisabledReason(action: ModelExportAction) {
      const reason = modelingDisabledReason()
      if (reason) return reason
      if (!actor.idle.value) return 'Finish or cancel the active modeling tool.'
      if (action === 'Make') {
        if (!isDesktop())
          return 'Open this project in the desktop app to use Make.'
        if (!machineApiEnabled.value)
          return 'Enable the machine API in Settings to use Make.'
        return deps.machineManager.noMachinesReason()
      }
    }
    const modelExportActions: ModelExportTarget = {
      disabledReason: exportDisabledReason,
      prepare: (action) => {
        if (exportDisabledReason(action)) return
        const command = defineCommand<ModelingCommands, ModelingCommandSchema>({
          type: action,
          groupId: 'modeling',
          can: (type) => actor.can({ type }),
          operation: deferOperation(
            (event: Parameters<typeof actor.send>[0]) => {
              if (!exportDisabledReason(action)) actor.send(event)
            }
          ),
          target: dialogTarget,
          reviewInputs,
          commandBarConfig: modelingCommandConfig,
          defaultScopes: [MODE_MODELING_COMMAND_SCOPE],
        })
        if (command && !isArray(command)) {
          return {
            ...command,
            useModelingDialog: !command.forceCommandBar,
          }
        }
      },
    }
    const isCurrentEditor = () =>
      !closed &&
      !context.editor.signal.aborted &&
      !context.editor.readOnly.peek() &&
      !deps.projectLifetime?.aborted &&
      context.scene.peek() === scene
    const expressionContext = () => ({
      model,
      selectionRanges: actor.selection.peek(),
    })
    const projectNamedViews = createNamedViewsCommand(
      scene.sceneInfra.camControls,
      context.settings,
      isCurrentEditor
    )
    const toolbarCommands = computed(() => {
      void model.kclProgramVersionSignal.value
      // An open dialog can retain its command after a replacement model has published.
      const dialogModel = scene.selection.model.value
      const dialogSource = context.editor.src.value
      const actorCommands = [
        ...commonCommands.value,
        ...Object.values(projectNamedViews),
        createExperimentalFeaturesCommand({
          scopes: [MODE_MODELING_COMMAND_SCOPE],
          readLevel: () =>
            scene.runtime.fileSettings.peek().experimentalFeatures,
          setLevel: async (level) => {
            if (!isCurrentEditor())
              return new Error('The selected editor is no longer available.')
            return setViewExperimentalFeatures(context, level)
          },
        }),
        {
          ...createParameterCommand(model, isCurrentEditor, expressionContext),
          scopes: [MODE_MODELING_COMMAND_SCOPE] as const,
        },
        {
          ...editParameterCommand(
            { kclManager: model, wasmInstance: wasm, isCurrentEditor },
            expressionContext
          ),
          scopes: [MODE_MODELING_COMMAND_SCOPE] as const,
        },
        {
          ...createKclImportCommand({
            kclManager: model,
            wasmInstance: wasm,
            getProject: deps.projectContents ?? (() => undefined),
            isCurrentEditor,
          }),
          scopes: [MODE_MODELING_COMMAND_SCOPE] as const,
        },
        ...defineCommandSet<ModelingCommands, ModelingCommandSchema>({
          groupId: 'modeling',
          target: dialogTarget,
          reviewInputs,
          can: (type) => actor.can({ type }),
          operation: {
            prepare: (event) =>
              Effect.suspend((): Effect.Effect<PreparedOperation, Error> => {
                if (!isGeometrySubmission(event))
                  return Effect.succeed(Effect.sync(() => actor.send(event)))
                const id = geometryToolId(event.type)
                const ast = scene.runtime.ast.peek()
                const sources = scene.runtime.sources.peek()
                const bytes = sources?.files.get(sources.src)
                if (
                  !event.data ||
                  !dialogModel ||
                  scene.selection.model.peek() !== dialogModel ||
                  context.editor.src.peek() !== dialogSource ||
                  !ast ||
                  !bytes ||
                  !isCurrentEditor() ||
                  !actor.idle.peek()
                ) {
                  return Effect.fail(
                    new Error('Wait for the current model before editing.')
                  )
                }
                const state = scene.runtime.state.peek()
                const request = new GeometryRequest(event, {
                  areaId: context.view.id,
                  editorId: context.editor.id,
                  ast,
                  execution: {
                    code: new TextDecoder().decode(bytes),
                    artifactGraph: state.artifactGraph,
                    variables: state.variables,
                    fileSettings: scene.runtime.fileSettings.peek(),
                    engineCommandManager: manager,
                    rustContext: rust,
                  },
                  wasmInstance: wasm,
                  check: (program) => mockExecAstAndReportErrors(program, rust),
                  current: () =>
                    isCurrentEditor() &&
                    scene.selection.model.peek() === dialogModel &&
                    !modelingDisabledReason(),
                })
                return context.tools.operation(id).prepare(request)
              }),
          },
          commandBarConfig: editingCommands,
          getDefaultDescription: modelingStdLibCommandSummary,
          scopes: [MODE_MODELING_COMMAND_SCOPE],
          forceDisable: !!modelingDisabledReason(),
          showExperimentalCommands: deps.userFeatures.has(
            EXPERIMENTAL_POINT_AND_CLICK_FLAG,
            false
          ),
        }),
      ]
      return context.editor.readOnly.value
        ? actorCommands.map((command) => ({ ...command, disabled: true }))
        : actorCommands
    })
    // Interactive previews also serve commands from companion Areas.
    const commandDefinitions = computed(() =>
      preview.value && !context.previewTools?.value ? [] : toolbarCommands.value
    )
    const commandScope = computed(
      () => toolbarModeNameToKeymapScope[toolbarMode(actor.interaction.value)]
    )
    const commandSource = deps.contextualCommands.register({
      view: context.view,
      commands: commandDefinitions,
      scopes: computed(() => [commandScope.value]),
    })
    const stopCommands = () => {
      commandSource.dispose()
      if (commands.context.peek().selectedCommand?.target === dialogTarget)
        commands.send({ type: 'Close' })
    }
    rollback.push(stopCommands)
    picking.attach()
    const defaultPlanes = computed(() => {
      const selected = activeDialog.value
      // Offset creation can pick a hidden base plane. Editing an existing
      // offset keeps the user's visibility choices, as do other scenes.
      if (
        selected?.name === 'Offset plane' &&
        !commands.context.value.argumentsToSubmit.nodeToEdit
      ) {
        return { xy: true, xz: true, yz: true }
      }
      return actor.visibility.value
    })
    const modelingInteraction: ModelingInteractionSession = {
      id: 'kcl.modeling',
      selection: picking.modeling,
      defaultPlanes,
    }
    const sketchInteraction: ModelingInteractionSession = {
      id: 'kcl.sketch',
      viewActive: actor.sketching,
      // Plane acquisition and legacy sketching still select model entities.
      // The solve sketch supplies its own geometry selection once it is active.
      selection: createActiveSelection(() =>
        actor.sketching.value ? picking.sketch : picking.modeling
      ),
      defaultPlanes,
      exit: () => (closed ? Promise.resolve() : actor.exitSketch()),
    }
    const stopRejoin = effect(() => {
      if (!closed && (actor.idle.value || actor.pickingPlane.value))
        scene.machineInput?.rejoin?.()?.catch(reportRejection)
    })
    rollback.push(stopRejoin)
    const stopInteraction = effect(() => {
      context.interactions.observe(
        actor.interaction.value === 'modeling'
          ? modelingInteraction
          : sketchInteraction,
        actor.busy.value ||
          scene.runtime.executing.value ||
          model.isExecutingSignal.value
      )
    })
    rollback.push(stopInteraction)
    const lifetime = new AbortController()
    function sketchDisabledReason() {
      const reason = modelingDisabledReason()
      if (reason) return reason
      if (context.editor.readOnly.value) return 'This file is read-only.'
      if (
        !actor.idle.value ||
        scene.selection.internalPicking.value ||
        scene.selection.dialogOpen.value
      )
        return 'Finish or cancel the active tool first.'
      if (
        scene.runtime.failed.value ||
        scene.runtime.executing.value ||
        !scene.selection.model.value
      )
        return 'Wait for the model to finish loading.'
    }
    function openPreviewCommand(id: string) {
      if (
        !preview.peek() ||
        sketchDisabledReason() ||
        commands.phase.peek() !== 'Closed'
      )
        return
      const command = toolbarCommands
        .peek()
        .find((item) => commandKey(item) === id)
      if (command?.groupId !== 'modeling' || command.disabled) return
      commands.send({ type: 'Open' })
      commands.send({ type: 'Select command', data: { command } })
    }
    const toolbarConfig = buildToolbarConfig(commands, {
      showExperimentalFeatures: deps.userFeatures.has(
        EXPERIMENTAL_POINT_AND_CLICK_FLAG,
        false
      ),
    })
    const sketchItems = toolbarConfig.sketchSolve.items.flatMap((item) =>
      item === 'break' ? [] : 'array' in item ? item.array : [item]
    )
    const sketchButtons = new Map(
      Object.entries(TOOLBAR_COMMAND_IDS.sketchSolve).map(
        ([key, command]) =>
          [key, sketchItems.find((item) => item.command === command)] as const
      )
    )
    function findSketch(name: string) {
      const sketches = [...model.artifactGraph.values()]
        .filter((item) => item.type === 'sketchBlock')
        .filter(
          (item) =>
            item.codeRef.range[2] === ROOT_MODULE_ID &&
            (!name ||
              getSketchVariableNameFromNodePath(
                item.codeRef.pathToNode,
                model.ast,
                wasm
              ) === name)
        )
      const [sketch] = sketches
      if (!sketch) return new Error('No matching sketch in the active file.')
      if (sketches.length !== 1)
        return new Error('Specify which sketch to edit by name.')
      if (sketch.visualEditingDisabled)
        return new Error('This sketch can only be edited in code.')
      return sketch
    }

    async function enterSketch(name: string) {
      const sketch = findSketch(name)
      if (sketch instanceof Error) return sketch
      actor.send({ type: 'Edit sketch solve', data: { artifactId: sketch.id } })
      try {
        await actor.until(
          (phase) => phase !== 'animating to existing sketch solve'
        )
      } catch {
        return new Error('The Modeling view closed during sketch entry.')
      }

      if (
        closed ||
        context.editor.readOnly.peek() ||
        !actor.sketching.peek() ||
        actor.sketch.peek()?.sketchId !== sketch.sketchId
      )
        return new Error('Could not enter the requested sketch.')
    }

    // Use the view's filtered toolbar, including dropdown items. Its callbacks
    // handle constraint selections, dimensioning and construction differently.
    async function sketchToolbar(
      tool: string,
      name = '',
      isCurrent: () => boolean = () => true
    ): Promise<Error | undefined> {
      const reason = modelingDisabledReason()
      if (reason) return new Error(reason)
      if (!isCurrent() || context.editor.readOnly.peek())
        return new Error('This sketch is no longer editable.')

      if (actor.pickingPlane.peek() && tool === 'cancel') {
        actor.send({ type: 'Cancel' })
        return
      }
      const editing = actor.sketching.peek()
      if (!editing) {
        const disabled = sketchDisabledReason()
        if (disabled) return new Error(disabled)
        if (tool === 'start' && !name) {
          actor.send({ type: 'Enter sketch', data: { forceNewSketch: true } })
          return
        }
      } else if (name) {
        const target = findSketch(name)
        if (target instanceof Error) return target
        if (target.sketchId !== actor.sketch.peek()?.sketchId)
          return new Error('Finish the current sketch before editing another.')
      }
      if (tool === 'edit') return editing ? undefined : enterSketch(name)
      if (tool === 'cancel' || tool === 'toolPicker') {
        if (!editing) return new Error('Open a sketch first.')
        actor.send(
          tool === 'cancel' ? { type: 'Cancel' } : { type: 'pick hovered tool' }
        )
        return
      }
      const button = sketchButtons.get(tool)
      if (
        !button ||
        (button.status !== 'available' && button.status !== 'experimental')
      )
        return new Error('That tool is unavailable in this sketch toolbar.')
      if (!editing) {
        if (tool === 'exit' || tool === 'construction')
          return new Error('Open a sketch first.')
        const error = await enterSketch(name)
        if (error) return error
      }

      const sketch = actor.sketch.peek()?.getSnapshot()
      if (
        !isCurrent() ||
        modelingDisabledReason() ||
        context.editor.readOnly.peek() ||
        !actor.sketching.peek() ||
        !sketch ||
        sketch.matches('switching tool') ||
        sketch.matches('unequipping tool') ||
        sketch.matches('exiting') ||
        sketch.matches('exiting with cleanup') ||
        scene.selection.dialogOpen.peek()
      )
        return new Error('The sketch is no longer available.')
      if (
        button.sketchSolveToolName &&
        button.sketchSolveToolName === actor.activeTool.peek()
      )
        return
      if (tool === 'construction' && !sketch.context.selectedIds.length)
        return new Error('Select sketch segments before toggling construction.')
      const props: ToolbarItemCallbackProps = {
        actions,
        sketch: toolbar.peek().sketch,
        isActive: false,
        keepSelection: false,
      }
      if (button.disabled?.(props))
        return new Error(
          'This toolbar action is disabled for the current selection.'
        )
      button.onClick(props)
      // The previous tool can still be disposing of its preview geometry.
      // Don't acknowledge the switch until the next tool owns the canvas.
      if (actor.sketch.peek()?.getSnapshot()?.matches('switching tool')) {
        try {
          const signal = AbortSignal.any([
            lifetime.signal,
            AbortSignal.timeout(5000),
          ])
          let stop: (() => void) | undefined
          let abort: (() => void) | undefined
          try {
            await new Promise<void>((resolve, reject) => {
              abort = () => reject(signal.reason)
              signal.throwIfAborted()
              signal.addEventListener('abort', abort, { once: true })
              stop = effect(() => {
                if (actor.activeTool.value === button.sketchSolveToolName)
                  resolve()
              })
            })
          } finally {
            stop?.()
            if (abort) signal.removeEventListener('abort', abort)
          }
        } catch {
          return new Error('Could not activate the requested sketch tool.')
        }
      }
    }
    let closing: Promise<void> | undefined
    const dispose = async () => {
      if (closed) return
      closed = true
      lifetime.abort()
      picking.stopInput()
      stopRejoin()
      stopInteraction()
      context.interactions.observe(undefined)

      stopCommands()
      stopEngine?.()
      stopGrid()
      stopTheme()
      stopModifiers()
      // Stop document publication first. Sketch exit may finish native
      // draft cleanup, but cannot overwrite a newer canonical source snapshot.
      document.suspend()
      scene.sceneInfra.resetMouseListeners()
      try {
        await actor.settle()
      } catch (failure) {
        reportRejection(failure)
      }
      stopCamera()
      model.controller = undefined
      actor.stop()
      document.dispose()
      cleanupSketchSolveGroup(scene.sceneInfra)
      entities.dispose()
      scene.sceneInfra.resetMouseListeners()

      try {
        await scene.runtime.nativeContextHost.run(async () => {})
      } finally {
        rust.destroy()
        lease.release()
        picking.release()
      }
    }
    const tree = treeActions(actor, picking.send, actor.send, (range) =>
      deleteOperation(
        model,
        range,
        getArtifactFromRange(range, model.artifactGraph) ?? undefined
      )
    )
    const actions = toolbarActions(actor.send, tree.pickPlane)
    const toolbar = computed(() => {
      const cursor =
        context.view.codeView.value?.plugin(codeCursor)?.offset.value
      const target =
        !context.sourceRunning.value &&
        !model.isExecutingSignal.value &&
        actor.idle.value
          ? sketchAtCursor(model.artifactGraph, cursor)
          : undefined
      return toolbarInputs(
        actor,
        model,
        wasm,
        actions,
        cursor !== undefined,
        target
      )
    })
    published = true
    return {
      signal: lifetime.signal,
      preview,
      sketchDisabledReason,
      sketchToolbar,
      tree,
      toolbar,
      scene,
      refreshSource: deps.refreshSketchSource,
      model,
      send: picking.send,
      pickingArgument: picking.argument,
      applyCodeSelection: picking.applyCodeSelection,
      keymapTree: deps.keymapTree,
      keymapScopes: deps.keymapScopes,
      rust,
      actor,
      dialogTarget,
      fields,
      wasm,
      commands,
      activeDialog,
      commandSource,
      attachCommandFocus: createModelingCommandFocus(
        commandSource,
        () => !(commands.phase.peek() === 'Closed')
      ),
      commandDefinitions,
      toolbarCommands,
      openPreviewCommand,
      modelExportActions,
      toolbarConfig,
      dispose: () => (closing ??= dispose()),
    }
  } catch (cause) {
    return isErr(cause)
      ? cause
      : new Error('Unable to start the modeling machine', { cause })
  } finally {
    if (!published)
      for (const release of rollback.reverse()) {
        try {
          release()
        } catch (error) {
          reportRejection(error)
        }
      }
  }
}
export type MachineModelingOwner = Exclude<
  Awaited<ReturnType<typeof openMachineModelingOwner>>,
  Error
>

/** Reconnection and executor replacement retire the old actor before publishing a new view-local owner. */
export function createMachineModelingHost(
  getContext: () => ModelingBehaviorContext,
  deps: Dependencies
) {
  const owner = signal<MachineModelingOwner | undefined>(undefined)
  const error = signal<Error | undefined>(undefined)
  let shutdownStarted = false
  // This counts requests to replace an owner, not native model executions.
  let ownerRequestRevision = 0
  // New owners wait for both published owners and late creation results to
  // finish disposal before borrowing the scene's native model again.
  let ownerCleanupQueue = Promise.resolve()
  let pendingOwnerCreation: Promise<MachineModelingOwner | Error> | undefined
  let parkedSelection: ReturnType<typeof captureModelingSelection>
  // A source refresh replaces the actor even while the user is choosing a
  // plane. Carry only that intent forward, never a plane ID from the old model.
  let choosingPlaneIn: KclSceneResource | undefined
  const close = async () => {
    ownerRequestRevision++
    const ownerToClose = owner.peek()
    owner.value = undefined
    const creationToDrain = pendingOwnerCreation
    pendingOwnerCreation = undefined
    ownerCleanupQueue = ownerCleanupQueue
      .then(async () => {
        await ownerToClose?.dispose()
        const lateOwner = await creationToDrain
        if (lateOwner && !isErr(lateOwner)) await lateOwner.dispose()
      })
      .then(() => undefined)
      .catch(reportRejection)
    await ownerCleanupQueue
  }
  let observedReadOnly = getContext().editor.readOnly.peek()
  let observedPreview = getContext().preview?.peek()
  const stop = effect(() => {
    const context = getContext()
    const scene = context.scene.value
    const target = scene?.selection.model.value
    const readOnly = context.editor.readOnly.value
    const preview = context.preview?.value
    if (choosingPlaneIn !== scene || readOnly) choosingPlaneIn = undefined
    if (shutdownStarted || !scene) {
      const leaving = owner.peek()
      if (
        leaving &&
        !shutdownStarted &&
        !context.preview?.peek() &&
        context.isSceneParked?.()
      )
        parkedSelection = captureModelingSelection(leaving)
      void close().catch(reportRejection)
      return
    }
    // Permission changes still retire an active sketch/dialog. Reopen an idle
    // owner so read-only views retain Export/Make without accepting edit commands.
    if (readOnly !== observedReadOnly || preview !== observedPreview) {
      observedReadOnly = readOnly
      observedPreview = preview
      void close().catch(reportRejection)
    }
    // A failed machine operation invalidates geometry picks, but its manager and
    // commands must remain available for recovery. Full runtime execution retires
    // this owner explicitly through borrowModel's invalidation callback.
    if (owner.peek()?.scene === scene) return
    if (!target) {
      void close().catch(reportRejection)
      return
    }
    const requestedRevision = ++ownerRequestRevision
    const creation = ownerCleanupQueue.then(() =>
      openMachineModelingOwner(context, scene, deps, () => {
        const current = owner.peek()
        if (current?.scene === scene && current.actor.pickingPlane.peek()) {
          choosingPlaneIn = scene
        }
        return close()
      })
    )
    pendingOwnerCreation = creation
    void creation
      .then(async (createdOwner) => {
        if (pendingOwnerCreation === creation) pendingOwnerCreation = undefined
        if (isErr(createdOwner)) {
          if (requestedRevision === ownerRequestRevision)
            error.value = createdOwner
          return
        }
        if (shutdownStarted || requestedRevision !== ownerRequestRevision) {
          await createdOwner.dispose()
          return
        }
        const selection = parkedSelection
        parkedSelection = undefined
        owner.value = createdOwner
        error.value = undefined
        if (selection && !context.preview?.peek())
          restoreModelingSelection(createdOwner, selection)
        if (choosingPlaneIn === scene) {
          choosingPlaneIn = undefined
          createdOwner.actor.send({
            type: 'Enter sketch',
            data: { forceNewSketch: true },
          })
        }
      })
      .catch((cause) => {
        if (requestedRevision === ownerRequestRevision)
          error.value = isErr(cause) ? cause : new Error(String(cause))
      })
  })
  return {
    owner: owner as ReadonlySignal<MachineModelingOwner | undefined>,
    error,
    closeDialog: () => {
      const current = owner.peek()
      if (
        current &&
        current.commands.context.peek().selectedCommand?.target ===
          current.dialogTarget
      )
        current.commands.send({ type: 'Close' })
    },
    dispose: () => {
      if (shutdownStarted) return ownerCleanupQueue
      shutdownStarted = true
      stop()
      return close()
    },
  }
}
export type MachineModelingHost = ReturnType<typeof createMachineModelingHost>

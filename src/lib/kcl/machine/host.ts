import { selectionAfterCut } from '@src/lib/kcl/machine/selectionAfterCut'
import { isGeometrySubmission } from '@src/lib/kcl/registry/geometryTools'
import { GeometryRequest, geometryToolId } from '@src/lib/kcl/tools/geometry'
import { mockExecAstAndReportErrors } from '@src/lang/modelingWorkflows'
import { createModelingCommandFocus } from '@src/lib/kcl/machine/commandFocus'
import {
  addLineHighlight,
  addLineHighlightEvent,
} from '@src/editor/highlightextension'
import { createExperimentalFeaturesCommand } from '@src/lib/kcl/modeling/experimentalFeaturesCommand'
import { withModelingCommandCompletion } from '@src/lib/kcl/modeling/commandCompletion'
import { applyLegacyCodemod } from '@src/lib/kcl/machine/legacyCodemods'
import { setViewExperimentalFeatures } from '@src/lib/kcl/modeling/viewCommands'
import { isModelingDialogCommand } from '@src/lib/commandUtils'
import { createNamedViewsCommand } from '@src/lib/commandBarConfigs/namedViewsConfig'
import type { FileEntry } from '@src/lib/project'
import {
  createKclImportCommand,
  createParameterCommand,
  editParameterCommand,
} from '@src/lib/kclCommands'
import { createActiveSelection } from '@src/lib/kcl/modeling/selection'
import type { SceneExecutionSettings } from '@src/lib/kcl/scene/executionSettings'
import { trackSelectionModifiers } from '@src/lib/selectionModifiers'
import { bindMachinePicking } from '@src/lib/kcl/machine/picking'
import type { KeymapTree, KeymapScope } from '@src/registry/contracts/keymap'
import {
  createToolbarCommands,
  TOOLBAR_COMMAND_IDS,
} from '@src/registry/extensions/commands/toolbarCommands'
import { createAppCommands } from '@src/registry/extensions/commands/appCommands'
import {
  computed,
  effect,
  untracked,
  signal,
  type ReadonlySignal,
} from '@preact/signals-core'
import { createActor, waitFor, type SnapshotFrom } from 'xstate'
import { KclManager, KclManagerEvents } from '@src/lang/KclManager'
import { getSketchVariableNameFromNodePath } from '@src/lang/queryAst'
import { ROOT_MODULE_ID } from '@src/lang/wasm'
import type { ProjectSystemDeps } from '@src/lib/projectSession/project'
import { createTextFileIO } from '@src/lib/projectSession/textFileIO'
import { createModelingDocumentAdapter } from '@src/lib/kcl/machine/document'
import type { ModelingBehaviorContext } from '@src/lib/kcl/modeling/behavior'
import type { ModelingInteractionSession } from '@src/lib/kcl/modeling/interactions'
import { hasMachineInput, type KclSceneResource } from '@src/lib/kcl/scene/open'
import {
  modelingMachine,
  type ModelingMachineEvent,
} from '@src/machines/modelingMachine'
import { bindModelingMachine } from '@src/machines/modelingMachineBinding'
import {
  modelingMachineCommandConfig,
  type ModelingCommandSchema,
} from '@src/lib/commandBarConfigs/modelingCommandConfig'
import { createMachineCommand } from '@src/lib/createMachineCommand'
import { commandKey } from '@src/lib/commandUtils'
import type {
  ModelExportTarget,
  ModelExportAction,
} from '@src/lib/kcl/modeling/modelExportActions'
import { isDesktop } from '@src/lib/isDesktop'
import { modelingStdLibCommandSummary } from '@src/lib/commandBarConfigs/modelingCommandStdLib'
import { createMachineCommands } from '@src/lib/registerMachineCommands'
import type { ContextualCommandsService } from '@src/lib/commands/contextual'
import {
  buildToolbarConfig,
  type ToolbarItemCallbackProps,
  modelingMachineStateToToolbarModeName,
  toolbarModeNameToKeymapScope,
  isSketchToolbarTransitioning,
} from '@src/lib/toolbar'
import { bindEngineConnectionSubscriptions } from '@src/lib/kcl/scene/modelingMachineSubscriptions'
import { createRustContext } from '@src/lib/rustContext'
import {
  refreshSketchSolveScale,
  cleanupSketchSolveGroup,
} from '@src/machines/sketchSolve/sketchSolveImpl'
import type { sketchSolveMachine } from '@src/machines/sketchSolve/sketchSolveDiagram'
import { MODE_MODELING_COMMAND_SCOPE } from '@src/registry/contracts/commands'
import type { CommandSystemService } from '@src/registry/contracts/commands'
import type { FileOperationsRegistryService } from '@src/registry/contracts/fileOperations'
import type { MachineManager } from '@src/lib/MachineManager'
import type {
  UserFeaturesService,
  UserFeaturesSettleService,
} from '@src/machines/userFeaturesMachine'
import { EXPERIMENTAL_POINT_AND_CLICK_FLAG } from '@src/lib/constants'
import { isErr, reportRejection } from '@src/lib/trap'
import { isArray } from '@src/lib/utils'
import {
  captureModelingSelection,
  restoreModelingSelection,
} from '@src/lib/kcl/machine/retainedSelection'

interface Dependencies {
  kclExecutionSettings: SceneExecutionSettings
  commands: CommandSystemService
  contextualCommands: ContextualCommandsService
  keymapTree: ReadonlySignal<KeymapTree>
  keymapScopes: ReadonlySignal<readonly KeymapScope[]>
  fileOperations: FileOperationsRegistryService
  userFeatures: UserFeaturesService & UserFeaturesSettleService
  machineManager: MachineManager
  project: ProjectSystemDeps['project']
  projectPath: ProjectSystemDeps['projectPath']
  projectContents?: () => FileEntry | undefined
  refreshSketchSource?: () => Promise<void>
  projectLifetime?: AbortSignal
  canExportSolidWorks?: () => boolean
}

/**
 * Let a view's legacy manager and modeling actor edit its already executed model.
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
    const commandsActor = commands.actor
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
      {
        ...scene.runtime.nativeContextHost,
        runExport: (work) =>
          scene.runtime.runExport(
            scene.localHost?.activeViewVisibility?.(),
            work
          ),
      }
    )
    rollback.push(() => rust.destroy())
    const document = createModelingDocumentAdapter(
      context.editor,
      lease.source,
      (text) => {
        const current = actor.getSnapshot()
        if (
          current.matches('sketchSolveMode') ||
          current.matches('animating to sketch solve mode')
        ) {
          // The manager's direct-edit handler updates sketch geometry and
          // detects removal. A full scene execution would first exit the tool.
          return lease.editSketchSource(text)
        }
        void invalidate().catch(reportRejection)
      }
    )
    rollback.push(document.dispose)
    const model = new KclManager(
      snapshot.src,
      context.editor.contents.peek(),
      {
        project: deps.project,
        projectPath: deps.projectPath,
        fileOperations: deps.fileOperations,
        // The document/save service observes source changes; project snapshots observe imports.
        // This manager must not install another filesystem watcher or persistence owner.
        textFileIO: createTextFileIO(deps.fileOperations, {
          watch: () => {},
          unwatch: () => {},
        }),
        wasmInstancePromise: context.wasm,
        settings: context.settings.actor,
        kclExecutionSettings: deps.kclExecutionSettings,
        commandBar: commandsActor,
        engineCommandManager: manager,
        rustContext: rust,
        userFeatures: deps.userFeatures,
      },
      0,
      {
        document,
        sceneInfra: scene.sceneInfra,
        publishState: lease.publish,
        highlightCode(ranges) {
          const code = context.view.codeView.peek()
          if (!code || !code.state.doc.eq(context.editor.state.doc)) return
          code.dispatch({
            effects: addLineHighlight.of(ranges),
            annotations: addLineHighlightEvent,
          })
        },
        selectCode(selection) {
          const code = context.view.codeView.peek()
          if (!code || !code.state.doc.eq(context.editor.state.doc)) return
          code.dispatch({ selection, scrollIntoView: true })
        },
      }
    )
    rollback.push(() => {
      model.close()
      model.sceneEntitiesManager.dispose()
    })
    const stopModifiers = trackSelectionModifiers(model)
    rollback.push(stopModifiers)
    model.adoptExecution(
      context.editor.contents.peek(),
      ast,
      scene.runtime.state.peek()
    )
    model.fileSettings = scene.runtime.fileSettings.peek()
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
    const actor = createActor(modelingMachine, {
      input: {
        sketchTools: context.sketchTools,
        isSceneCurrent: () => context.scene.peek() === scene,
        kclManager: model,
        canExportSolidWorks: deps.canExportSolidWorks,
        engineCommandManager: manager,
        rustContext: rust,
        machineManager: deps.machineManager,
        commandBarActor: commandsActor,
        projectRef: {
          get current() {
            return deps.project.peek()
          },
        },
        wasmInstance: wasm,
        store: {
          cameraProjection:
            context.settings.current.peek().modeling.cameraProjection,
          defaultUnit: context.settings.current.peek().modeling.defaultUnit,
        },
      },
    })
    const modelingSnapshot = signal(actor.getSnapshot())
    const sketchActive = computed(
      () =>
        modelingMachineStateToToolbarModeName(modelingSnapshot.value) !==
          'modeling' || isSketchToolbarTransitioning(modelingSnapshot.value)
    )
    // Plane picking needs the same input and commands as the sketch itself.
    const preview = computed(
      () => !!context.preview?.value && !sketchActive.value
    )
    const sketchSnapshot = signal<
      SnapshotFrom<typeof sketchSolveMachine> | undefined
    >(undefined)
    const commandState = signal(commandsActor.getSnapshot())
    const commandSubscription = commandsActor.subscribe((snapshot) => {
      commandState.value = snapshot
    })
    rollback.push(() => commandSubscription.unsubscribe())
    let closed = false
    const picking = bindMachinePicking({
      scene,
      model,
      actor,
      modelingSnapshot,
      sketchSnapshot,
      commandState,
      readOnly: context.editor.readOnly,
      preview,
      wasm,
      isInputBlocked: () => closed,
    })
    rollback.push(picking.release, picking.stopInput)
    const unbind = bindModelingMachine(actor, model)
    rollback.push(unbind, () => actor.stop())
    let stopSketchSubscription: (() => void) | undefined
    let sketchActor: unknown
    const subscription = actor.subscribe({
      next: (next) => {
        modelingSnapshot.value = next
        if (!closed && (next.matches('idle') || next.matches('Sketch no face')))
          scene.machineInput?.rejoin?.()?.catch(reportRejection)
        const ref = next.children.sketchSolveMachine
        if (ref !== sketchActor) {
          // Sketch entry positions the camera even when the first geometry only loads on undo.
          if (ref) scene.localHost?.claimInitialCameraFrame?.()
          stopSketchSubscription?.()
          sketchActor = ref
          sketchSnapshot.value = ref?.getSnapshot() as
            | SnapshotFrom<typeof sketchSolveMachine>
            | undefined
          const sub = ref?.subscribe((snapshot) => {
            sketchSnapshot.value = snapshot as SnapshotFrom<
              typeof sketchSolveMachine
            >
          })
          stopSketchSubscription = () => sub?.unsubscribe()
        }
      },
      error: (error) =>
        context.interactions.reportError(
          isErr(error) ? error : new Error(String(error))
        ),
    })
    rollback.push(
      () => subscription.unsubscribe(),
      () => stopSketchSubscription?.()
    )
    const stopTheme = scene.sceneInfra.themeChange.add(() => {
      const current = sketchSnapshot.peek()?.context
      if (current) refreshSketchSolveScale(current)
    })
    rollback.push(stopTheme)
    const stopGrid = effect(() => {
      if (!modelingSnapshot.value.matches('sketchSolveMode')) return
      const { modeling } = context.settings.current.value
      void modeling.showSketchGrid.currentSignal.value
      void modeling.fixedSizeGrid.currentSignal.value
      void modeling.majorGridSpacing.currentSignal.value
      void modeling.minorGridsPerMajor.currentSignal.value
      untracked(() => model.sceneEntitiesManager.updateSketchGrid())
    })
    rollback.push(stopGrid)
    const done = (event: Event) =>
      lease.completed(
        (event as CustomEvent).detail,
        model.hasEditsSinceLastExecutionSignal.peek()
          ? undefined
          : model.errors[0]
      )
    model.addEventListener(KclManagerEvents.ExecutionDone, done)
    actor.start()
    // The scene executed before this actor could observe the empty graph.
    if (model.artifactGraph.size === 0)
      actor.send({ type: 'Artifact graph emptied' })
    const stopEngine = bindEngineConnectionSubscriptions({
      context: actor.getSnapshot().context,
      send: (event) => actor.send(event),
      getState: () => actor.getSnapshot(),
      acceptsPick: () => !scene.selection.internalPicking.peek(),
      subscribeToPointQueries: picking.subscribeToPointQueries,
    })
    rollback.push(() => stopEngine?.())
    const commonCommands = computed(() => [
      ...createToolbarCommands(
        () => model,
        () => deps.userFeatures,
        context.sketchTools?.value
      ),
      ...createAppCommands(() => model),
    ])
    const {
      Export: _export,
      Make: _make,
      ...editingCommands
    } = modelingMachineCommandConfig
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
      if (context.sourceRunning.value || model.isExecutingSignal.value)
        return 'Wait for the model to finish running.'
    }
    function exportDisabledReason(action: ModelExportAction) {
      const reason = modelingDisabledReason()
      if (reason) return reason
      if (!modelingSnapshot.value.matches('idle'))
        return 'Finish or cancel the active modeling tool.'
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
        const command = createMachineCommand<
          typeof modelingMachine,
          ModelingCommandSchema
        >({
          type: action,
          groupId: 'modeling',
          state: modelingSnapshot.peek(),
          send: (event: Parameters<typeof actor.send>[0]) => {
            if (!exportDisabledReason(action)) actor.send(event)
          },
          actor,
          commandBarConfig: modelingMachineCommandConfig,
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
      selectionRanges: modelingSnapshot.peek().context.selectionRanges,
    })
    const projectNamedViews = createNamedViewsCommand(
      scene.sceneInfra.camControls,
      context.settings.actor,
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
        ...createMachineCommands({
          machineId: 'modeling',
          actor,
          state: modelingSnapshot.value,
          send: (event) => {
            if (!isGeometrySubmission(event)) return actor.send(event)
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
              !actor.getSnapshot().matches('idle')
            ) {
              return new Error('Wait for the current model before editing.')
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
              check: async (program) => {
                const error = await mockExecAstAndReportErrors(program, rust)
                if (error) return error
                // Closing the dialog restores highlights on the old model.
                // Finish those requests before the edit replaces its geometry.
                await scene.selection.finishPendingHighlights()
              },
              current: () =>
                isCurrentEditor() &&
                scene.selection.model.peek() === dialogModel &&
                !modelingDisabledReason(),
            })
            const before = actor.getSnapshot().context.selectionRanges
            return context.tools.run(id, request).then((result) => {
              if (result instanceof Error) return result
              const current = actor.getSnapshot().context.selectionRanges
              const selection = selectionAfterCut(event, before, current)
              if (selection !== current)
                actor.send({
                  type: 'Set selection',
                  data: {
                    selectionType: 'mirrorCodeMirrorSelections',
                    selection,
                  },
                })
              return result
            })
          },
          commandBarConfig: editingCommands,
          getDefaultDescription: modelingStdLibCommandSummary,
          scopes: [MODE_MODELING_COMMAND_SCOPE],
          forceDisable: !!modelingDisabledReason(),
          showExperimentalCommands: deps.userFeatures.has(
            EXPERIMENTAL_POINT_AND_CLICK_FLAG,
            false
          ),
        }).map((command) =>
          withModelingCommandCompletion(
            command,
            model,
            () =>
              modelingDisabledReason() ??
              (!isCurrentEditor()
                ? 'The selected editor is no longer editable.'
                : undefined),
            async (name, data) => {
              const event = { type: name, data } as ModelingMachineEvent
              const before = actor.getSnapshot().context.selectionRanges
              const receipt = await applyLegacyCodemod({
                input: {
                  event,
                  kclManager: model,
                  rustContext: rust,
                  wasmInstance: wasm,
                },
              })
              const current = actor.getSnapshot().context.selectionRanges
              const selection = selectionAfterCut(event, before, current)
              if (selection !== current)
                actor.send({
                  type: 'Set selection',
                  data: {
                    selectionType: 'mirrorCodeMirrorSelections',
                    selection,
                  },
                })
              return receipt
            }
          )
        ),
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
      () =>
        toolbarModeNameToKeymapScope[
          modelingMachineStateToToolbarModeName(modelingSnapshot.value)
        ]
    )
    const commandSource = deps.contextualCommands.register({
      view: context.view,
      commands: commandDefinitions,
      scopes: computed(() => [commandScope.value]),
    })
    const stopCommands = () => {
      commandSource.dispose()
      if (
        commandsActor.getSnapshot().context.selectedCommand?.machineActor ===
        actor
      )
        commands.send({ type: 'Close' })
    }
    rollback.push(stopCommands)
    picking.attach()
    const defaultPlanes = computed(() => {
      const command = commandState.value
      const selected = command.context.selectedCommand
      // Offset creation can pick a hidden base plane. Editing an existing
      // offset keeps the user's visibility choices, as do other scenes.
      if (
        !command.matches('Closed') &&
        selected?.machineActor === actor &&
        selected.name === 'Offset plane' &&
        isModelingDialogCommand(selected) &&
        !command.context.argumentsToSubmit.nodeToEdit
      ) {
        return { xy: true, xz: true, yz: true }
      }
      return modelingSnapshot.value.context.defaultPlaneVisibility
    })
    const modelingInteraction: ModelingInteractionSession = {
      id: 'kcl.modeling',
      selection: picking.modeling,
      defaultPlanes,
    }
    const sketchInteraction: ModelingInteractionSession = {
      id: 'kcl.sketch',
      viewActive: computed(() =>
        modelingSnapshot.value.matches('sketchSolveMode')
      ),
      // Plane acquisition and legacy sketching still select model entities.
      // The solve sketch supplies its own geometry selection once it is active.
      selection: createActiveSelection(() =>
        modelingSnapshot.value.matches('sketchSolveMode')
          ? picking.sketch
          : picking.modeling
      ),
      defaultPlanes,
      exit: async () => {
        if (closed) return
        // Finish entry before asking the existing machine to leave. Its sketch
        // exit flow owns native draft cleanup before a local viewport rejoins.
        await waitFor(
          actor,
          (snapshot) =>
            snapshot.status !== 'active' ||
            !isSketchToolbarTransitioning(snapshot)
        )
        if (closed || actor.getSnapshot().status !== 'active') return
        const snapshot = actor.getSnapshot()
        if (snapshot.matches('sketchSolveMode'))
          actor.send({ type: 'Exit sketch' })
        else if (snapshot.matches('Sketch no face'))
          actor.send({ type: 'Cancel' })
        else return
        await waitFor(
          actor,
          (snapshot) => snapshot.status !== 'active' || snapshot.matches('idle')
        )
      },
    }
    const stopInteraction = effect(() => {
      const current = modelingSnapshot.value
      const sketch = sketchActive.value
      context.interactions.observe(
        sketch ? sketchInteraction : modelingInteraction,
        isSketchToolbarTransitioning(current) ||
          (!sketch && !current.matches('idle')) ||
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
        !modelingSnapshot.value.matches('idle') ||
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
        !commandsActor.getSnapshot().matches('Closed')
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
        await waitFor(
          actor,
          (state) => !state.matches('animating to existing sketch solve'),
          {
            signal: lifetime.signal,
          }
        )
      } catch {
        return new Error('The Modeling view closed during sketch entry.')
      }
      const state = actor.getSnapshot()
      if (
        closed ||
        context.editor.readOnly.peek() ||
        !state.matches({ sketchSolveMode: 'active' }) ||
        state.context.sketchSolveId !== sketch.sketchId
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
      const current = actor.getSnapshot()
      if (current.matches('Sketch no face') && tool === 'cancel') {
        actor.send({ type: 'Cancel' })
        return
      }
      const editing = current.matches({ sketchSolveMode: 'active' })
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
        if (target.sketchId !== current.context.sketchSolveId)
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
      const state = actor.getSnapshot()
      const sketch = sketchSnapshot.peek()
      if (
        !isCurrent() ||
        modelingDisabledReason() ||
        context.editor.readOnly.peek() ||
        !state.matches({ sketchSolveMode: 'active' }) ||
        !sketch ||
        sketch.matches('releasing tool') ||
        sketch.matches('exiting') ||
        sketch.matches('exiting with cleanup') ||
        scene.selection.dialogOpen.peek()
      )
        return new Error('The sketch is no longer available.')
      if (button.isActive?.(state)) return
      if (tool === 'construction' && !sketch.context.selectedIds.length)
        return new Error('Select sketch segments before toggling construction.')
      const props: ToolbarItemCallbackProps = {
        modelingState: state,
        modelingSend: (event) => actor.send(event),
        sketchPathId: false,
        editorHasFocus: false,
        isActive: false,
        keepSelection: false,
      }
      if (button.disabled?.(state, wasm, props))
        return new Error(
          'This toolbar action is disabled for the current selection.'
        )
      button.onClick(props)
      // The previous tool can still be disposing of its preview geometry.
      // Don't acknowledge the switch until the next tool owns the canvas.
      if (sketchSnapshot.peek()?.matches('releasing tool')) {
        try {
          await waitFor(actor, (next) => !!button.isActive?.(next), {
            signal: lifetime.signal,
            timeout: 5000,
          })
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
      stopInteraction()
      context.interactions.observe(undefined)
      commandSubscription.unsubscribe()
      stopCommands()
      stopEngine?.()
      stopSketchSubscription?.()
      stopGrid()
      stopTheme()
      stopModifiers()
      // Stop document publication first. The legacy exit flow may finish native
      // draft cleanup, but cannot overwrite a newer canonical source snapshot.
      document.suspend()
      scene.sceneInfra.resetMouseListeners()
      try {
        await waitFor(
          actor,
          (snapshot) =>
            snapshot.status !== 'active' ||
            snapshot.matches('idle') ||
            snapshot.matches('Sketch no face') ||
            snapshot.matches('sketchSolveMode')
        )
        if (actor.getSnapshot().matches('sketchSolveMode')) {
          actor.send({ type: 'Exit sketch' })
          await waitFor(
            actor,
            (snapshot) =>
              snapshot.status !== 'active' || snapshot.matches('idle')
          )
        } else if (actor.getSnapshot().matches('Sketch no face'))
          actor.send({ type: 'Cancel' })
      } catch (failure) {
        reportRejection(failure)
      }
      subscription.unsubscribe()
      unbind()
      actor.stop()
      model.close()
      document.dispose()
      cleanupSketchSolveGroup(scene.sceneInfra)
      model.sceneEntitiesManager.dispose()
      scene.sceneInfra.resetMouseListeners()
      scene.sceneInfra.setSend(() => {})
      manager.modelingSend = () => {}
      try {
        await scene.runtime.nativeContextHost.run(async () => {})
      } finally {
        rust.destroy()
        lease.release()
        picking.release()
      }
    }
    published = true
    return {
      signal: lifetime.signal,
      preview,
      sketchDisabledReason,
      sketchToolbar,
      scene,
      model,
      pickingArgument: picking.argument,
      applyCodeSelection: picking.applyCodeSelection,
      keymapTree: deps.keymapTree,
      keymapScopes: deps.keymapScopes,
      rust,
      actor,
      modelingSnapshot,
      sketchSnapshot,
      commands,
      commandSource,
      attachCommandFocus: createModelingCommandFocus(
        commandSource,
        () => !commands.actor.getSnapshot().matches('Closed')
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
        if (
          current?.scene === scene &&
          current.actor.getSnapshot().matches('Sketch no face')
        ) {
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
        current.commands.actor.getSnapshot().context.selectedCommand
          ?.machineActor === current.actor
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

import type { Diagnostic } from '@codemirror/lint'
import { computed, signal } from '@preact/signals-core'
import { SceneInfra } from '@src/clientSideScene/sceneInfra'
import { createEmptyAst } from '@src/editor/plugins/ast'
import env from '@src/env'
import {
  ARG_ANGLE,
  ARG_END_ABSOLUTE_X,
  ARG_END_ABSOLUTE_Y,
  ARG_LENGTH,
  ARG_LENGTH_X,
  ARG_LENGTH_Y,
} from '@src/lang/constants'
import { createArrayExpression } from '@src/lang/create'
import { compilationIssuesToDiagnostics } from '@src/lang/errors'
import { executeAst } from '@src/lang/langHelpers'
import { getSettingsAnnotation } from '@src/lang/queryAst'
import { testPrograms } from '@src/lang/testHelpers/program'
import { findKwArg, findKwArgAny } from '@src/lang/util'
import type { CallExpressionKw, Expr, ParseResult } from '@src/lang/wasm'
import {
  emptyExecState,
  execStateFromRust,
  parse,
  resultIsOk,
} from '@src/lang/wasm'
import {
  initialiseWasmNode,
  loadAndInitialiseWasmInstance,
} from '@src/lang/wasmUtilsNode'
import { createEditorDocument } from '@src/lib/editors/document'
import { ConnectionManager } from '@src/lib/engineConnection/connectionManager'
import { EngineConnectionManagerEvents } from '@src/lib/engineConnection/utils'
import { testFileOperations } from '@src/lib/fileSystem/testScheduler'
import type { ExecuteCode } from '@src/lib/kcl/execution/results'
import { createModelingResults } from '@src/lib/kcl/execution/results'
import { createModelingDocumentAdapter } from '@src/lib/kcl/machine/document'
import type { ModelingServices } from '@src/lib/kcl/modeling/sessionController'
import type { InteractionInputs } from '@src/lib/kcl/modeling/inputs'
import type { ModelingController } from '@src/lib/kcl/modeling/interaction'
import type { ModelingSessionInput } from '@src/lib/kcl/modeling/sessionController'
import { bindModelingSource } from '@src/lib/kcl/modeling/source'
import { sketchHistory } from '@src/lib/kcl/registry/checkpoints'
import { planeVisibility } from '@src/lib/kcl/scene/planes'
import type { SketchDocument } from '@src/lib/kcl/sketch/document'
import { MachineManager } from '@src/lib/MachineManager'
import { createProjectForTest } from '@src/lib/projectTestUtils'
import { createRustContext } from '@src/lib/rustContext'
import { defaultSelectionFilter } from '@src/lib/selectionFilterUtils'
import { createSettings } from '@src/lib/settings/initialSettings'
import { getSettingsFromActorContext } from '@src/lib/settings/settingsUtils'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import { commandBarMachine } from '@src/machines/commandBarMachine'
import { settingsMachine } from '@src/machines/settingsMachine'
import {
  type UserFeaturesSettleService,
  UserFeaturesState,
} from '@src/machines/userFeaturesMachine'
import { provideWasmPromise } from '@src/registry/contracts/wasm'
import { join } from 'path'
import { onTestFinished } from 'vitest'
import { createActor } from 'xstate'

export { createProjectForTest } from '@src/lib/projectTestUtils'

/**
 * Throw x if it's an Error. Only use this in tests.
 */
export function assertNotErr<T>(x: T): asserts x is Exclude<T, Error> {
  if (x instanceof Error) {
    // eslint-disable-next-line suggest-no-throw/suggest-no-throw
    throw x
  }
}

/**
Find the angle and some sort of length parameter from an angledLine-ish call.
E.g. finds the (angle, length) in angledLine or the (angle, endAbsoluteX) in angledLineToX
*/
export function findAngleLengthPair(call: CallExpressionKw): Expr | undefined {
  const angle = findKwArg(ARG_ANGLE, call)
  const lengthLike = findKwArgAny(
    [
      ARG_LENGTH,
      ARG_LENGTH_X,
      ARG_LENGTH_Y,
      ARG_END_ABSOLUTE_X,
      ARG_END_ABSOLUTE_Y,
    ],
    call
  )
  if (angle && lengthLike) {
    return createArrayExpression([angle, lengthLike])
  }
}

/**
 * A user-features service whose fetch has already settled, so gated code
 * proceeds immediately in tests.
 */
export function createSettledUserFeaturesForTest(): UserFeaturesSettleService {
  return {
    actor: {
      getSnapshot: () => ({
        matches: (state) => state === UserFeaturesState.Ready,
        context: {
          fetchedAt: new Date(),
        },
      }),
      subscribe: () => ({
        unsubscribe: () => {},
      }),
    },
  }
}

/**
 * Build independent legacy managers and a native context for an integration session.
 * The caller owns dispose(), including when a disconnected session is retired before retrying.
 */
export async function buildTheWorldAndConnectToEngine({
  webrtc = true,
  geometryOnly = false,
  signal: abortSignal,
}: {
  webrtc?: boolean
  geometryOnly?: boolean
  signal?: AbortSignal
} = {}) {
  const instancePromise = initialiseWasmNode()
  const machineManager = new MachineManager()
  const commandBarActor = createActor(commandBarMachine, {
    input: {
      commands: [],
      wasmInstancePromise: instancePromise,
      machineManager,
    },
  }).start()
  const settingsActor = createActor(settingsMachine, {
    input: {
      fileOperations: testFileOperations,
      commandBarActor,
      defaultProjectLibraries: [],
      projectLibrarySettingDefaultPolicies: [],
      extensionSettings: {},
      ...createSettings(),
      wasmInstancePromise: instancePromise,
    },
  })
  const engineCommandManager = new ConnectionManager({
    settingsActor,
  })
  const rustContext = createRustContext(
    instancePromise,
    engineCommandManager,
    settingsActor
  )
  const kclManager = createTestInteraction({
    fileOperations: testFileOperations,
    wasmInstancePromise: instancePromise,
    commandBar: commandBarActor,
    engineCommandManager,
    rustContext,
    project: signal(createProjectForTest()),
  })
  const dispose = () => {
    kclManager.close()
    engineCommandManager.tearDown({
      route: 'service-disposed',
      initiatedBy: 'client',
    })
    rustContext.destroy()
    commandBarActor.stop()
    settingsActor.stop()
    machineManager.stop()
  }
  try {
    await new Promise<void>((resolve, reject) => {
      const cleanup = () => {
        abortSignal?.removeEventListener('abort', aborted)
        engineCommandManager.removeEventListener(
          EngineConnectionManagerEvents.Offline,
          disconnected
        )
      }
      const fail = (error: unknown) => {
        cleanup()
        reject(error)
      }
      const disconnected = () =>
        fail(
          new Error('The test engine connection closed before authentication')
        )
      const aborted = () =>
        fail(new Error('Opening the test engine connection was cancelled'))
      if (abortSignal?.aborted) {
        aborted()
        return
      }
      abortSignal?.addEventListener('abort', aborted, { once: true })
      engineCommandManager.addEventListener(
        EngineConnectionManagerEvents.Offline,
        disconnected
      )
      void engineCommandManager
        .start({
          token: env().VITE_ZOO_API_TOKEN || '',
          width: 256,
          height: 256,
          setStreamIsReady: () => {},
          callbackOnUnitTestingConnection: (message: string) => {
            if (message === 'auth_token_invalid') {
              fail(
                new Error(
                  'auth_token_invalid for the engine. Please set VITE_ZOO_API_TOKEN to the development token.'
                )
              )
            } else if (message === 'auth success') {
              cleanup()
              resolve()
            }
          },
          unitTestWebrtc: webrtc,
          unitTestGeometryOnly: geometryOnly,
          geometryOnly,
          rustContext,
        })
        .catch(fail)
    })
    return {
      instance: await instancePromise,
      engineCommandManager,
      engineSessionId: engineCommandManager.engineSessionId,
      rustContext,
      kclManager,
      commandBarActor,
      settingsActor,
      machineManager,
      dispose,
    }
  } catch (error) {
    dispose()
    return Promise.reject(error)
  }
}

/**
 * Loads the WASM wrapper module. Left sync
 * because some systems in our app await the Promise anyway.
 */
export async function loadWasm() {
  const WASM_PATH = join(process.cwd(), 'public/kcl_wasm_lib_bg.wasm')
  const instancePromise = loadAndInitialiseWasmInstance(WASM_PATH)
  return instancePromise
}
export function createTestWasmRegistryItem(
  wasmPromise: Promise<ModuleType> = loadWasm()
) {
  return [provideWasmPromise(() => wasmPromise)]
}

/**
 * "Building the world" in Node consists of only the WASM module.
 *
 * Must use for Node integration tests, because some non-Node systems
 * like `kclManager.editorView` rely on browser window APIs that break in Node
 * testing environments.
 */
export async function buildTheWorldNode() {
  const instance = loadWasm()
  return {
    instance,
  }
}

// Initialize all the singletons and the WASM blob but do not connect to the engine
export async function buildTheWorldAndNoEngineConnection(mockWasm = false) {
  const instancePromise = mockWasm
    ? Promise.resolve({} as ModuleType)
    : loadWasm()
  const machineManager = new MachineManager()
  const commandBarActor = createActor(commandBarMachine, {
    input: {
      commands: [],
      wasmInstancePromise: instancePromise,
      machineManager,
    },
  }).start()
  const settingsActor = createActor(settingsMachine, {
    input: {
      fileOperations: testFileOperations,
      commandBarActor,
      defaultProjectLibraries: [],
      projectLibrarySettingDefaultPolicies: [],
      extensionSettings: {},
      ...createSettings(),
      wasmInstancePromise: instancePromise,
    },
  })
  const engineCommandManager = new ConnectionManager({
    settingsActor,
  })
  const rustContext = createRustContext(
    instancePromise,
    engineCommandManager,
    settingsActor
  )
  const kclManager = createTestInteraction({
    fileOperations: testFileOperations,
    wasmInstancePromise: instancePromise,
    commandBar: commandBarActor,
    engineCommandManager,
    rustContext,
    project: signal(createProjectForTest()),
  })
  settingsActor.start()
  return {
    instance: await instancePromise,
    engineCommandManager: kclManager.engineCommandManager,
    rustContext: kclManager.rustContext,
    sceneInfra: kclManager.sceneInfra,
    kclManager,
    geometry: kclManager,
    sketchModel: kclManager,
    fields: kclManager,
    selectionEditor: kclManager,
    results: kclManager,
    captureOutput: () => () => true,
    output: kclManager,
    sketchDocument: kclManager,
    sceneEntitiesManager: kclManager.sceneEntitiesManager,
    commandBarActor,
    settingsActor,
    machineManager,
  }
}

/** Complete legacy machine dependencies for integration tests without an engine connection. */
export async function buildModelingMachineInput(): Promise<
  ModelingSessionInput &
    Pick<
      Awaited<ReturnType<typeof buildTheWorldAndNoEngineConnection>>,
      'commandBarActor' | 'kclManager'
    >
> {
  const world = await buildTheWorldAndNoEngineConnection()
  onTestFinished(() => {
    world.kclManager.close()
    world.rustContext.destroy()
    world.sceneInfra.dispose()
    world.settingsActor.stop()
    world.commandBarActor.stop()
  })
  return {
    ...world,
    wasmInstance: world.instance,
    isCommandOpen: () => !world.commandBarActor.getSnapshot().matches('Closed'),
  }
}

/** Test worlds use the same shared history as a Modeling view. */
export function createTestInteraction(deps: InteractionInputs, initial = '') {
  const source = createEditorDocument(initial, () => true)
  const editor = {
    ...source.document,
    get state() {
      return source.document.state
    },
    id: Symbol(),
    classification: signal(undefined),
    src: signal<string | undefined>('some-file'),
    readOnly: signal(false),
  }
  sketchHistory.capability.setup({
    editor,
    onDispose: (fn) =>
      editor.signal.addEventListener('abort', fn, { once: true }),
  })
  const document = createModelingDocumentAdapter(
    editor,
    (text) => {
      const instance = wasm.peek()
      if (instance) publish(text, instance)
    },
    () => undefined
  )
  const sceneInfra = new SceneInfra(
    deps.engineCommandManager,
    deps.wasmInstancePromise,
    () => getSettingsFromActorContext(deps.rustContext.settingsActor)
  )
  const entities = sceneInfra.acquireSketchEntities()
  const state = signal(emptyExecState())
  const executing = signal(false)
  const wasm = signal<ModuleType>()
  void deps.wasmInstancePromise.then((instance) => {
    wasm.value = instance
  })
  const executedSource = signal(initial)
  const ast = signal(createEmptyAst())
  const version = signal<ParseResult['kclVersion']>(null)
  const parseDiagnostics = signal<Diagnostic[]>([])
  function publish(code: string, instance: ModuleType) {
    const parsed = parse(code, instance)
    version.value = parsed instanceof Error ? null : parsed.kclVersion
    parseDiagnostics.value =
      parsed instanceof Error
        ? []
        : compilationIssuesToDiagnostics(parsed.errors, code)
    if (parsed instanceof Error || !resultIsOk(parsed)) return null
    ast.value = parsed.program
    return parsed.program
  }

  const { results, reportErrors, setSketchSolveDiagnostics } =
    createModelingResults(
      'some-file',
      document.code,
      {
        version,
        parseDiagnostics,
        events: new EventTarget(),
        failed: signal(false),
        logs: signal([]),
        executing,
        state,
        fileSettings: computed(() => {
          if (!wasm.value) return {}
          const settings = getSettingsAnnotation(ast.value, wasm.value)
          return settings instanceof Error ? {} : settings
        }),
        executedSource,
      },
      ast
    )
  const executeCode: ExecuteCode = async (
    code = document.code.peek(),
    options = {}
  ) => {
    const instance = await deps.wasmInstancePromise
    if (editor.signal.aborted || code !== document.code.peek()) return
    const program = publish(code, instance)
    if (!program) return
    executing.value = true
    try {
      const result = await executeAst({
        ast: program,
        rustContext: deps.rustContext,
        path: results.path,
      })
      state.value = result.execState
      reportErrors(result.errors)
      executedSource.value = code
    } finally {
      executing.value = false
    }
    if (!editor.signal.aborted && code === document.code.peek())
      await options.frameScene?.()
  }
  const syncSketchSolveOutcome: SketchDocument['syncSketchSolveOutcome'] = (
    text,
    delta
  ) => {
    executedSource.value = text
    const next = execStateFromRust(delta.exec_outcome)
    state.value = {
      ...next,
      namedViews: next.namedViews ?? state.peek().namedViews,
    }
  }
  const interaction: { controller?: ModelingController } = {}
  const model = Object.assign(results, deps, interaction, {
    setSketchSolveDiagnostics,
    astSignal: ast,
    sceneInfra,
    sceneEntitiesManager: entities,
    source: bindModelingSource(
      document,
      document.bind(() => {}),
      deps.wasmInstancePromise,
      executeCode,
      results.diagnosticsSignal
    ),
    executeCode,
    syncSketchSolveOutcome,
    sketchExecuted: () => {},
    flushPendingEditorExecution: async () => {},
    ...planeVisibility(deps.rustContext, deps.engineCommandManager),
    selectionFilter: signal(defaultSelectionFilter),
    isShiftDown: false,
    close() {
      document.dispose()
      entities.dispose()
      source.dispose()
    },
  })
  testPrograms.set(model, { ast, executedSource })
  return model
}

/** Session tests without a mounted canvas still run real controller transitions. */
export const headlessSceneControls: ModelingServices['controls'] = {
  restoreScene: () => {},
  setPlanes: () => {},
  filter: () => {},
  stop: () => {},
  setPlane: () => {},
  enterSketch: () => {},
  animate: () => {},
  centerOnSelection: () => {},
}

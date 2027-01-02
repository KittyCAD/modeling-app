import type { SettingsActorType } from '@src/machines/settingsMachine'
import { effect, signal } from '@preact/signals-core'
import {
  buildModelingMachineInput,
  createProjectForTest,
  loadWasm,
} from '@src/unitTestUtils'
import * as screenshot from '@src/lib/screenshot'
import * as desktop from '@src/lib/desktop'
import * as wasmRuntime from '@src/lib/wasmRuntime'
import { projectFsManager } from '@src/lang/std/fileSystemManager'
import type { Diagnostic } from '@codemirror/lint'
import { EditorView } from '@codemirror/view'
import { LocalRenderer } from '@src/clientSideScene/localRenderer/LocalRenderer'
import type {
  SceneGraphDelta,
  SourceDelta,
} from '@rust/kcl-lib/bindings/FrontendApi'
import type { Operation } from '@rust/kcl-lib/bindings/Operation'
import type { KclErrorWithOutputs } from '@rust/kcl-lib/bindings/KclErrorWithOutputs'
import type { ResolvedViewBatch } from '@rust/kcl-lib/bindings/ResolvedViewBatch'
import { lineWrappingCompartment } from '@src/editor'
import {
  artifactGraphField,
  setArtifactGraphEffect,
} from '@src/editor/plugins/artifacts'
import { createEmptyAst } from '@src/editor/plugins/ast'
import { KclManager, KclManagerEvents } from '@src/lang/KclManager'
import { openMachineTestView } from '@src/lib/kcl/machine/hostTestUtils'
import { cloudStorageService } from '@src/lib/cloudProjects/registry/contract'
import fsZds from '@src/lib/fs-zds'
import { posix } from '@chainner/node-path'
import { KCLError } from '@src/lang/errors'
import { Connection } from '@src/lib/engineConnection/connection'
import { File } from '@src/lib/projectSession'
import { EDITOR_SAVE_DEBOUNCE_MS } from '@src/lib/constants'
import { DEFAULT_KCL_VERSION } from '@src/lib/kclVersion'
import { createSettings } from '@src/lib/settings/initialSettings'
import { Themes } from '@src/lib/theme'
import * as UserFeatures from '@src/machines/userFeaturesMachine'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { waitFor } from 'xstate'

const clientErrorMocks = vi.hoisted(() => ({
  reportFileOperationError: vi.fn(),
}))
const toastMocks = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
}))

// Headless editor tests must not bootstrap the global browser App.
vi.mock('@src/lib/boot', () => ({ useApp: vi.fn(), useSingletons: vi.fn() }))

vi.mock('@src/lib/fileSystem/operationErrors', () => ({
  reportFileOperationError: clientErrorMocks.reportFileOperationError,
}))
vi.mock('react-hot-toast', () => ({
  default: toastMocks,
}))

import {
  codeRefFromRange,
  defaultArtifactGraph,
} from '@src/lang/std/artifactGraph'
import {
  createKclManagerTestHarness,
  getLatestDispatchedDiagnostics,
} from '@src/lang/testHelpers/kclManagerTestHarness'
import type { Artifact, ArtifactGraph, ExecState } from '@src/lang/wasm'
import { defaultNodePath, emptyExecState, parse } from '@src/lang/wasm'
import { getOperationVariableName } from '@src/lib/operations'
import { modelingMachine } from '@src/machines/modelingMachine'
import { generateModelingMachineDefaultContext } from '@src/machines/modelingSharedContext'
import { createSceneGraphDelta } from '@src/machines/sketchSolve/tools/sketchToolTestUtils'

function waitForSettingsIdle(actor: SettingsActorType) {
  return waitFor(actor, (snapshot) => snapshot.matches('idle'))
}

function setEditorBuffer(editor: KclManager, code: string) {
  editor.updateCodeEditor(code, {
    shouldExecute: false,
    shouldWriteToDisk: false,
  })
}

function createDeferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })

  return { promise, resolve, reject }
}

function resolvedViews(objectId: string): ResolvedViewBatch {
  return {
    defaultView: { [objectId]: false },
    namedViews: [],
    failures: [],
  }
}

function engineExecutionError(): KclErrorWithOutputs {
  return {
    error: {
      kind: 'engine',
      details: {
        msg: 'Engine execution failed',
        sourceRanges: [[0, 0, 0]],
        backtrace: [],
      },
    },
    nonFatal: [],
    variables: {},
    operations: { map: {} },
    artifactCommands: [],
    artifactGraph: { map: {}, itemCount: 0 },
    refactorMetadata: [],
    sceneGraph: null,
    filenames: {},
    sourceFiles: {},
    defaultPlanes: null,
    engineSceneGeneration: 2,
  }
}

function commitEditorBuffer(editor: KclManager, code: string) {
  editor.updateCodeEditor(code, {
    shouldExecute: false,
    shouldWriteToDisk: true,
  })
}

function switchFileInBackground(
  editor: KclManager,
  path: string,
  code?: string
) {
  return KclManager.fromFile(
    new File(path, editor.textFileIO),
    editor.systemDeps,
    editor,
    code,
    { shouldSyncRustOnOpen: false, backgroundSave: true }
  )
}

async function flushPromises(count = 2) {
  for (let i = 0; i < count; i += 1) {
    await Promise.resolve()
  }
}

function getRecoverySnapshotKey(path: string) {
  return `kclRecovery:${path}`
}

function createDiagnostic(
  from: number,
  to: number,
  message: string
): Diagnostic {
  return {
    from,
    to,
    message,
    severity: 'error',
  }
}

function createEmptySceneGraphDelta(): SceneGraphDelta {
  return {
    new_graph: [] as unknown as SceneGraphDelta['new_graph'],
    new_objects: [],
    invalidates_ids: true,
    exec_outcome: [] as unknown as SceneGraphDelta['exec_outcome'],
  }
}

function createLiveOperation(name: string, index: number): Operation {
  return {
    type: 'VariableDeclaration',
    name,
    value: {
      type: 'Number',
      value: index,
      ty: { type: 'Unknown' },
    },
    visibility: 'default',
    nodePath: defaultNodePath(),
    sourceRange: [index, index + 1, 0],
  }
}

function createArtifactGraphWithPreviousFileEntry(): ArtifactGraph {
  const artifactGraph = defaultArtifactGraph()
  artifactGraph.set('previous-file-artifact', {
    id: 'previous-file-artifact',
    type: 'plane',
    paths: [],
    codeRef: {
      range: [0, 1, 0],
      pathToNode: defaultNodePath(),
    },
  } as unknown as Artifact)

  return artifactGraph
}

type ExecStateTestApi = {
  execState: ReturnType<typeof emptyExecState>
}

function enableSketchSolveEditorExecution(kclManager: KclManager) {
  kclManager.modelingState = {
    matches: (value: unknown) => value === 'sketchSolveMode',
  } as unknown as NonNullable<KclManager['modelingState']>
  kclManager.engineCommandManager.connection = {
    disconnectAll: () => {},
    connected: true,
  } as unknown as typeof kclManager.engineCommandManager.connection
}

async function startInterruptibleEditorExecution() {
  const features = vi
    .spyOn(UserFeatures, 'waitForUserFeaturesSettled')
    .mockResolvedValue(undefined)
  const { app, kclManager } = createKclManagerTestHarness('x = 1')
  const instance = await kclManager.wasmInstancePromise
  const ast = await kclManager.safeParse(kclManager.code)
  if (!ast) expect.fail('Expected the initial KCL to parse')
  vi.useFakeTimers()
  const manager = kclManager.engineCommandManager
  const connection = new Connection({
    url: 'ws://editor-execution.test',
    token: '',
    handleOnDataChannelMessage: vi.fn(),
    recordShutdownTrigger: () => false,
    tearDownManager: vi.fn(),
    rejectPendingCommand: vi.fn(),
    handleMessage: vi.fn(),
    getCloudProjectId: () => undefined,
  })
  connection.connected = true
  vi.spyOn(connection, 'send').mockImplementation(() => {})
  manager.connection = connection
  manager.started = true
  const commandId = '00000000-0000-4000-8000-000000000001'
  const unwind = Promise.withResolvers<undefined>()
  const latest = Promise.withResolvers<ReturnType<typeof emptyExecState>>()
  const finalState = { ...emptyExecState(), engineSceneGeneration: 2 }
  const publishedGenerations: Array<number | null> = []
  const stopObserving = effect(() => {
    publishedGenerations.push(kclManager.engineSceneGenerationSignal.value)
  })
  const parseFlags: boolean[] = []
  vi.spyOn(kclManager.rustContext, 'parseForExecution').mockImplementation(
    async (code) => {
      parseFlags.push(manager.executionIsStale)
      return parse(code, instance)
    }
  )
  let active = 0
  let maximumActive = 0
  let executions = 0
  const execute = vi
    .spyOn(kclManager.rustContext, 'execute')
    .mockImplementation(async () => {
      active += 1
      maximumActive = Math.max(maximumActive, active)
      const first = executions++ === 0
      try {
        if (!first) return await latest.promise
        try {
          await manager.sendModelingCommandFromWasm(
            commandId,
            '[0,0,0]',
            JSON.stringify({
              type: 'modeling_cmd_req',
              cmd_id: commandId,
              cmd: { type: 'begin_execution', enable_render: true },
            }),
            '{}'
          )
          return finalState
        } catch (failure) {
          // Model Wasm unwinding after the real pending command is rejected.
          await unwind.promise
          const partial = emptyExecState()
          throw new KCLError(
            failure instanceof DOMException && failure.name === 'AbortError'
              ? 'execution_interrupted'
              : 'engine',
            String(failure),
            [0, 0, 0],
            [],
            [],
            partial.variables,
            partial.operations,
            partial.artifactGraph,
            partial.filenames,
            null,
            99
          )
        }
      } finally {
        active -= 1
      }
    })
  const initialExecution = kclManager.executeAst({ ast })
  await vi.waitFor(() =>
    expect(manager.pendingCommands).toHaveProperty(commandId)
  )
  return {
    kclManager,
    manager,
    commandId,
    execute,
    initialExecution,
    unwind,
    latest,
    finalState,
    parseFlags,
    publishedGenerations,
    maximumActive: () => maximumActive,
    async dispose() {
      manager.rejectAllModelingCommands()
      unwind.resolve(undefined)
      latest.resolve(finalState)
      await Promise.allSettled([
        initialExecution,
        kclManager.flushPendingEditorExecution(),
      ])
      stopObserving()
      manager.started = false
      kclManager.close()
      await app.dispose()
      features.mockRestore()
    },
  }
}

afterEach(() => {
  vi.clearAllMocks()
  vi.clearAllTimers()
  vi.useRealTimers()
  localStorage?.clear()
})

describe('KclManager line wrapping settings', () => {
  it('follows replacement settings and stops watching when closed', async () => {
    const { app, kclManager } = createKclManagerTestHarness()
    const wrapsLines = () =>
      lineWrappingCompartment.get(kclManager.editorView.state) ===
      EditorView.lineWrapping
    try {
      await waitForSettingsIdle(app.settings.actor)
      const originalSetting =
        app.settings.actor.getSnapshot().context.textEditor.textWrapping
      originalSetting.user = true
      expect(wrapsLines()).toBe(true)
      originalSetting.user = false
      expect(wrapsLines()).toBe(false)

      const extensionSettings =
        app.settings.actor.getSnapshot().context.extensionSettings
      const replacement = createSettings(extensionSettings)
      replacement.textEditor.textWrapping.user = true
      app.settings.actor.send({
        type: 'Set all settings',
        settings: replacement,
      })
      await waitFor(
        app.settings.actor,
        (snapshot) =>
          snapshot.context.textEditor.textWrapping ===
          replacement.textEditor.textWrapping
      )
      expect(wrapsLines()).toBe(true)

      // The effect must unsubscribe from the discarded Setting instance.
      originalSetting.user = true
      originalSetting.user = false
      expect(wrapsLines()).toBe(true)
      replacement.textEditor.textWrapping.user = false
      expect(wrapsLines()).toBe(false)

      kclManager.close()
      const updateWrapping = vi.spyOn(kclManager, 'setEditorLineWrapping')
      replacement.textEditor.textWrapping.user = true
      const afterClose = createSettings(extensionSettings)
      app.settings.actor.send({
        type: 'Set all settings',
        settings: afterClose,
      })
      await waitFor(
        app.settings.actor,
        (snapshot) =>
          snapshot.context.textEditor.textWrapping ===
          afterClose.textEditor.textWrapping
      )
      expect(updateWrapping).not.toHaveBeenCalled()
    } finally {
      kclManager.close()
      await app.dispose()
    }
  })
})

describe('KclManager default plane visibility', () => {
  it.each([
    { visible: true, all: false },
    { visible: false, all: false },
    { visible: true, all: true },
    { visible: false, all: true },
  ])('updates the requested planes together: %j', async ({ visible, all }) => {
    const { app, kclManager } = createKclManagerTestHarness('')
    const planes = {
      xy: 'xy-plane',
      yz: 'yz-plane',
      xz: 'xz-plane',
      negXy: 'negative-xy',
      negYz: 'negative-yz',
      negXz: 'negative-xz',
    }
    const hidden = vi
      .spyOn(kclManager.engineCommandManager, 'setObjectsHidden')
      .mockResolvedValue(undefined)
    const individual = vi
      .spyOn(kclManager.engineCommandManager, 'setPlaneHidden')
      .mockResolvedValue(undefined)
    vi.spyOn(kclManager, 'defaultPlanes', 'get').mockReturnValue(planes)
    try {
      await (visible ? kclManager.showPlanes(all) : kclManager.hidePlanes(all))
      const ids = [planes.xy, planes.yz, planes.xz]
      if (all) ids.push(planes.negXy, planes.negYz, planes.negXz)
      expect(hidden).toHaveBeenCalledExactlyOnceWith(
        new Map(ids.map((id) => [id, !visible]))
      )
      expect(individual).not.toHaveBeenCalled()
    } finally {
      kclManager.close()
      await app.dispose()
    }
  })
})

describe('KclManager runtime API', () => {
  it('selects an unnamed offset plane at the start of the file after an AST update', async () => {
    const code = 'offsetPlane(XY, offset = 15)'
    const { app, kclManager } = createKclManagerTestHarness(code)
    try {
      const ast = await kclManager.safeParse(code)
      if (!ast) return expect.fail('Expected valid KCL to parse')
      const codeRef = codeRefFromRange([0, code.length, 0], ast)
      const { selections } = await kclManager.updateAst(ast, false, {
        focusPath: [codeRef.pathToNode],
      })
      expect(selections?.graphSelections).toEqual([{ codeRef }])
    } finally {
      kclManager.close()
      await app.dispose()
    }
  })

  it('does not expose the test-only panic hook in normal builds', async () => {
    const module = await loadWasm()
    expect(module.parse_wasm).toBeTypeOf('function')
    for (const capability of ['Context', 'default', 'initSync'])
      expect(Reflect.has(module, capability)).toBe(false)
    expect(Reflect.has(module, 'e2e_panic')).toBe(false)
  })
})

describe('KclManager settings ownership', () => {
  it.each([true, false])(
    'uses light sketch colors on the black Retro CAD and Phosphor background while the local preference is %s',
    async (useLocalRenderer) => {
      const { app, kclManager } = createKclManagerTestHarness()
      try {
        await waitFor(app.settings.actor, (snapshot) =>
          snapshot.matches('idle')
        )
        const settings = app.settings.get()
        settings.modeling.useLocalRenderer.user = useLocalRenderer

        for (const geometryOnly of [true, false]) {
          kclManager.engineCommandManager.connection = {
            disconnectAll: () => {},
            geometryOnly,
          } as typeof kclManager.engineCommandManager.connection
          for (const mode of ['retrocad', 'phosphor'] as const) {
            settings.modeling.viewportRendering.user = mode
            await kclManager.updateTheme(Themes.Light, false)
            // Both renderers draw these styles on black, so sketches get light colors.
            expect(kclManager.sceneInfra.theme).toBe(Themes.Light)
          }
        }
      } finally {
        kclManager.engineCommandManager.connection = undefined
        await app.dispose()
      }
    }
  )

  function mockEngineSettings(kclManager: KclManager) {
    const engine = kclManager.engineCommandManager
    engine.started = true
    const setTheme = vi.spyOn(engine, 'setTheme').mockResolvedValue(undefined)
    const setViewportRendering = vi
      .spyOn(engine, 'setViewportRendering')
      .mockImplementation(() => {})
    const setHighlightEdges = vi
      .spyOn(engine, 'setHighlightEdges')
      .mockResolvedValue(undefined)
    const setDefaultSystemProperties = vi
      .spyOn(engine, 'setDefaultSystemProperties')
      .mockResolvedValue(undefined)
    const executeCode = vi
      .spyOn(kclManager, 'executeCode')
      .mockResolvedValue(undefined)
    const sendSceneCommand = vi
      .spyOn(engine, 'sendSceneCommand')
      .mockResolvedValue(null)
    engine.connection = {
      disconnectAll: () => {},
      connected: true,
      websocket: { readyState: WebSocket.OPEN },
      deferredConnection: null,
    } as typeof engine.connection
    return {
      setTheme,
      setViewportRendering,
      setHighlightEdges,
      setDefaultSystemProperties,
      executeCode,
      sendSceneCommand,
    }
  }

  it('applies repeated backface colors without reexecuting or clearing the model', async () => {
    const code = '@settings(kclVersion = 3.0)\nlength = 10\n'
    const { app, kclManager } = createKclManagerTestHarness(code)
    try {
      await waitFor(app.settings.actor, (snapshot) => snapshot.matches('idle'))
      const mocks = mockEngineSettings(kclManager)
      mocks.setDefaultSystemProperties.mockRestore()
      const execute = vi.spyOn(kclManager.rustContext, 'execute')
      kclManager.setSceneSettingsActive(true)
      await flushPromises(12)
      for (const mock of Object.values(mocks)) mock.mockClear()

      const colors = [
        { hex: '#ff0000', rgba: { r: 1, g: 0, b: 0, a: 1 } },
        { hex: '#00ff00', rgba: { r: 0, g: 1, b: 0, a: 1 } },
        { hex: '#0000ff', rgba: { r: 0, g: 0, b: 1, a: 1 } },
      ]
      for (const color of colors) {
        app.settings.get().modeling.backfaceColor.user = color.hex
        await flushPromises(12)
        expect(mocks.sendSceneCommand).toHaveBeenCalledWith(
          expect.objectContaining({
            type: 'modeling_cmd_req',
            cmd: expect.objectContaining({
              type: 'set_default_system_properties',
              backface_color: color.rgba,
            }),
          })
        )
        expect(mocks.executeCode).not.toHaveBeenCalled()
        expect(execute).not.toHaveBeenCalled()
        expect(kclManager.code).toBe(code)
        mocks.sendSceneCommand.mockClear()
      }
    } finally {
      await app.dispose()
    }
  })

  it('reapplies settings changed during execution without another render or a cache clear', async () => {
    const code = '@settings(kclVersion = 3.0)\nx = 2\n'
    const { app, kclManager } = createKclManagerTestHarness(code)
    try {
      await waitFor(app.settings.actor, (snapshot) => snapshot.matches('idle'))
      const ast = await kclManager.safeParse(code)
      if (ast === null)
        throw new Error('Expected the settings fixture to parse')
      const mocks = mockEngineSettings(kclManager)
      mocks.setDefaultSystemProperties.mockRestore()
      kclManager.engineCommandManager.started = true
      kclManager.setSceneSettingsActive(true)
      await flushPromises(12)
      for (const mock of Object.values(mocks)) mock.mockClear()
      const pending = createDeferred<typeof kclManager.execState>()
      const execute = vi
        .spyOn(kclManager.rustContext, 'execute')
        .mockReturnValueOnce(pending.promise)

      const rendering = kclManager.executeAst({ ast, executionId: 7001 })
      await vi.waitFor(() => expect(execute).toHaveBeenCalledOnce())
      const settings = app.settings.get().modeling
      settings.backfaceColor.user = '#00ff00'
      settings.showScaleGrid.user = !settings.showScaleGrid.current
      await flushPromises(12)
      expect(mocks.sendSceneCommand).toHaveBeenCalledWith(
        expect.objectContaining({
          cmd: expect.objectContaining({
            type: 'set_default_system_properties',
            backface_color: { r: 0, g: 1, b: 0, a: 1 },
          }),
        })
      )
      mocks.sendSceneCommand.mockClear()

      // The executor can apply its captured older preferences before returning.
      // Completion must restore the latest UI settings without rerunning KCL.
      pending.resolve(kclManager.execState)
      await rendering
      await flushPromises(12)

      expect(mocks.sendSceneCommand).toHaveBeenCalledWith(
        expect.objectContaining({
          cmd: expect.objectContaining({
            type: 'set_default_system_properties',
            backface_color: { r: 0, g: 1, b: 0, a: 1 },
          }),
        })
      )
      expect(mocks.sendSceneCommand).toHaveBeenCalledWith(
        expect.objectContaining({
          cmd: {
            type: 'object_visible',
            object_id: 'cfa78409-653d-4c26-96f1-7c45fb784840',
            hidden: !settings.showScaleGrid.current,
          },
        })
      )
      expect(execute).toHaveBeenCalledOnce()
      expect(mocks.executeCode).not.toHaveBeenCalled()
      expect(kclManager.code).toBe(code)
    } finally {
      await app.dispose()
    }
  })

  it('updates fixed-grid scaling directly using the model units', async () => {
    const { app, kclManager } = createKclManagerTestHarness()
    try {
      await waitFor(app.settings.actor, (snapshot) => snapshot.matches('idle'))
      const mocks = mockEngineSettings(kclManager)
      const execute = vi.spyOn(kclManager.rustContext, 'execute')
      kclManager.fileSettings = { defaultLengthUnit: 'in' }
      kclManager.setSceneSettingsActive(true)
      await flushPromises(12)
      expect(mocks.sendSceneCommand).toHaveBeenCalledWith(
        expect.objectContaining({
          cmd: { type: 'set_grid_scale', value: 10, units: 'in' },
        })
      )
      mocks.sendSceneCommand.mockClear()

      app.settings.get().modeling.fixedSizeGrid.user = false
      await flushPromises(12)
      expect(mocks.sendSceneCommand).toHaveBeenCalledWith(
        expect.objectContaining({ cmd: { type: 'set_grid_auto_scale' } })
      )
      mocks.sendSceneCommand.mockClear()

      app.settings.get().modeling.fixedSizeGrid.user = true
      await flushPromises(12)
      expect(mocks.sendSceneCommand).toHaveBeenCalledWith(
        expect.objectContaining({
          cmd: { type: 'set_grid_scale', value: 10, units: 'in' },
        })
      )
      mocks.sendSceneCommand.mockClear()

      kclManager.fileSettings = { defaultLengthUnit: 'cm' }
      await flushPromises(12)
      expect(mocks.sendSceneCommand).toHaveBeenCalledWith(
        expect.objectContaining({
          cmd: { type: 'set_grid_scale', value: 10, units: 'cm' },
        })
      )
      expect(mocks.executeCode).not.toHaveBeenCalled()
      expect(execute).not.toHaveBeenCalled()
    } finally {
      await app.dispose()
    }
  })

  it('reacts to shared SSAO only when the effective cloud style changes', async () => {
    const { app, kclManager } = createKclManagerTestHarness()
    try {
      await waitFor(app.settings.actor, (snapshot) => snapshot.matches('idle'))
      const { setViewportRendering } = mockEngineSettings(kclManager)
      const settings = app.settings.get()
      settings.modeling.enableSSAO.user = true
      kclManager.setSceneSettingsActive(true)
      expect(setViewportRendering).toHaveBeenLastCalledWith('ssao')
      settings.modeling.enableSSAO.user = false
      expect(setViewportRendering).toHaveBeenLastCalledWith('noeffect')
      settings.modeling.viewportRendering.user = 'retrocad'
      expect(setViewportRendering).toHaveBeenLastCalledWith('retrocad')
      setViewportRendering.mockClear()
      settings.modeling.enableSSAO.user = true
      expect(setViewportRendering).not.toHaveBeenCalled()
      settings.modeling.viewportRendering.user = 'default'
      expect(setViewportRendering).toHaveBeenCalledExactlyOnceWith('ssao')
    } finally {
      await app.dispose()
    }
  })

  it('updates each editor and its local scene directly from settings', async () => {
    const { app, kclManager } = createKclManagerTestHarness()
    try {
      await waitForSettingsIdle(app.settings.actor)
      const settings = app.settings.get()
      const blink = vi.spyOn(kclManager, 'setCursorBlinking')
      const theme = vi.spyOn(kclManager, 'setEditorTheme')
      const grid = vi.spyOn(kclManager.sceneEntitiesManager, 'updateSketchGrid')

      settings.textEditor.blinkingCursor.user = false
      expect(blink).toHaveBeenLastCalledWith(false)
      expect(
        kclManager.editorView.dom.style.getPropertyValue('--cursor-color')
      ).toBe('transparent')
      settings.app.theme.user = Themes.Light
      expect(theme).toHaveBeenLastCalledWith('light')
      settings.app.allowOrbitInSketchMode.user = true
      expect(
        kclManager.sceneInfra.camControls._setting_allowOrbitInSketchMode
      ).toBe(true)
      grid.mockClear()
      settings.modeling.majorGridSpacing.user =
        settings.modeling.majorGridSpacing.current + 1
      expect(grid).toHaveBeenCalledTimes(1)

      kclManager.close()
      blink.mockClear()
      theme.mockClear()
      grid.mockClear()
      settings.textEditor.blinkingCursor.user = true
      settings.app.theme.user = Themes.Dark
      settings.modeling.majorGridSpacing.user = 42
      expect(blink).not.toHaveBeenCalled()
      expect(theme).not.toHaveBeenCalled()
      expect(grid).not.toHaveBeenCalled()
    } finally {
      await app.dispose()
    }
  })

  it('applies the latest scene settings when an inactive editor becomes active', async () => {
    const { app, kclManager } = createKclManagerTestHarness()
    try {
      await waitForSettingsIdle(app.settings.actor)
      const mocks = mockEngineSettings(kclManager)
      const settings = app.settings.get()
      settings.app.theme.user = Themes.Light
      settings.modeling.highlightEdges.user = false
      settings.modeling.backfaceColor.user = '#123456'
      expect(mocks.setTheme).not.toHaveBeenCalled()
      expect(mocks.setHighlightEdges).not.toHaveBeenCalled()
      expect(mocks.setDefaultSystemProperties).not.toHaveBeenCalled()

      kclManager.setSceneSettingsActive(true)
      expect(mocks.setTheme).toHaveBeenLastCalledWith(
        Themes.Light,
        expect.any(Function)
      )
      expect(mocks.setHighlightEdges).toHaveBeenLastCalledWith(
        false,
        expect.any(Function)
      )
      expect(mocks.setDefaultSystemProperties).toHaveBeenLastCalledWith(
        '#123456',
        expect.any(Function)
      )

      kclManager.setSceneSettingsActive(false)
      mocks.setTheme.mockClear()
      settings.app.theme.user = Themes.Dark
      expect(mocks.setTheme).not.toHaveBeenCalled()
      kclManager.setSceneSettingsActive(true)
      expect(mocks.setTheme).toHaveBeenCalledExactlyOnceWith(
        Themes.Dark,
        expect.any(Function)
      )
    } finally {
      await app.dispose()
    }
  })

  it('follows replacement settings without resending unchanged engine values', async () => {
    const { app, kclManager } = createKclManagerTestHarness()
    try {
      await waitForSettingsIdle(app.settings.actor)
      const mocks = mockEngineSettings(kclManager)
      kclManager.setSceneSettingsActive(true)
      await flushPromises(12)
      for (const mock of Object.values(mocks)) mock.mockClear()
      const replacement = createSettings(
        app.settings.actor.getSnapshot().context.extensionSettings
      )
      app.settings.actor.send({
        type: 'Set all settings',
        settings: replacement,
      })
      await waitFor(
        app.settings.actor,
        (snapshot) => snapshot.context.modeling === replacement.modeling
      )
      expect(mocks.setTheme).not.toHaveBeenCalled()
      expect(mocks.setHighlightEdges).not.toHaveBeenCalled()
      expect(mocks.setDefaultSystemProperties).not.toHaveBeenCalled()
      expect(mocks.executeCode).not.toHaveBeenCalled()
      expect(mocks.sendSceneCommand).not.toHaveBeenCalled()

      replacement.app.theme.user = Themes.Light
      expect(mocks.setTheme).toHaveBeenLastCalledWith(
        Themes.Light,
        expect.any(Function)
      )
      replacement.modeling.highlightEdges.user =
        !replacement.modeling.highlightEdges.current
      expect(mocks.setHighlightEdges).toHaveBeenCalledTimes(1)
      expect(mocks.executeCode).not.toHaveBeenCalled()
    } finally {
      await app.dispose()
    }
  })

  it.each(['showScaleGrid', 'fixedSizeGrid', 'highlightEdges'] as const)(
    'applies %s directly for only the active manager without rerendering KCL',
    async (name) => {
      const { app, kclManager } = createKclManagerTestHarness()
      const other = new KclManager('other.kcl', '', kclManager.systemDeps)
      try {
        await waitForSettingsIdle(app.settings.actor)
        const mocks = mockEngineSettings(kclManager)
        const otherExecute = vi
          .spyOn(other, 'executeCode')
          .mockResolvedValue(undefined)
        kclManager.setSceneSettingsActive(true)
        await flushPromises(12)
        for (const mock of Object.values(mocks)) mock.mockClear()
        const setting = app.settings.get().modeling[name]
        setting.user = !setting.current
        await flushPromises(12)
        if (name === 'highlightEdges') {
          expect(mocks.setHighlightEdges).toHaveBeenCalledExactlyOnceWith(
            setting.current,
            expect.any(Function)
          )
        } else {
          expect(mocks.sendSceneCommand).toHaveBeenCalledTimes(3)
        }
        expect(mocks.executeCode).not.toHaveBeenCalled()
        expect(otherExecute).not.toHaveBeenCalled()

        kclManager.setSceneSettingsActive(false)
        other.setSceneSettingsActive(true)
        await flushPromises(12)
        for (const mock of Object.values(mocks)) mock.mockClear()
        setting.user = !setting.current
        await flushPromises(12)
        if (name === 'highlightEdges') {
          expect(mocks.setHighlightEdges).toHaveBeenCalledExactlyOnceWith(
            setting.current,
            expect.any(Function)
          )
        } else {
          expect(mocks.sendSceneCommand).toHaveBeenCalledTimes(3)
        }
        expect(mocks.executeCode).not.toHaveBeenCalled()
        expect(otherExecute).not.toHaveBeenCalled()
      } finally {
        other.close()
        await app.dispose()
      }
    }
  )

  it.each([
    'showSketchGrid',
    'majorGridSpacing',
    'minorGridsPerMajor',
  ] as const)(
    'refreshes %s without clearing or rerendering the engine scene',
    async (name) => {
      const { app, kclManager } = createKclManagerTestHarness()
      try {
        await waitForSettingsIdle(app.settings.actor)
        const mocks = mockEngineSettings(kclManager)
        kclManager.setSceneSettingsActive(true)
        const grid = vi.spyOn(
          kclManager.sceneEntitiesManager,
          'updateSketchGrid'
        )
        const setting = app.settings.get().modeling[name]
        const current = setting.current
        setting.user = typeof current === 'boolean' ? !current : current + 1
        expect(grid).toHaveBeenCalledTimes(1)
        expect(mocks.executeCode).not.toHaveBeenCalled()
      } finally {
        await app.dispose()
      }
    }
  )

  it.each(['sketchSolveMode'])(
    'does not reapply camera projection during %s',
    async (mode) => {
      const { app, kclManager } = createKclManagerTestHarness()
      try {
        await waitForSettingsIdle(app.settings.actor)
        const controls = kclManager.sceneInfra.camControls
        const projection = vi.spyOn(controls, 'engineCameraProjection', 'set')
        kclManager.modelingState = {
          matches: (state: unknown) => state === mode,
        } as unknown as NonNullable<KclManager['modelingState']>
        kclManager.setSceneSettingsActive(true)
        app.settings.get().modeling.cameraProjection.user =
          controls.engineCameraProjection === 'perspective'
            ? 'orthographic'
            : 'perspective'
        expect(projection).not.toHaveBeenCalled()
      } finally {
        await app.dispose()
      }
    }
  )

  it.each([
    'closed',
    'inactive',
    'different file',
    'different project',
    'reopened file',
  ])(
    'does not continue a grid update after its manager has a %s scene owner',
    async (state) => {
      const { app, kclManager } = createKclManagerTestHarness()
      try {
        await waitFor(app.settings.actor, (snapshot) =>
          snapshot.matches('idle')
        )
        const mocks = mockEngineSettings(kclManager)
        kclManager.setSceneSettingsActive(true)
        await flushPromises(12)
        for (const mock of Object.values(mocks)) mock.mockClear()
        const firstCommand = createDeferred<null>()
        mocks.sendSceneCommand.mockReturnValueOnce(firstCommand.promise)
        const setting = app.settings.get().modeling.showScaleGrid
        setting.user = !setting.current
        await flushPromises(2)
        expect(mocks.sendSceneCommand).toHaveBeenCalledExactlyOnceWith(
          expect.objectContaining({
            cmd: {
              type: 'object_visible',
              object_id: 'cfa78409-653d-4c26-96f1-7c45fb784840',
              hidden: !setting.current,
            },
          })
        )

        if (state === 'closed') kclManager.close()
        else if (state === 'inactive') kclManager.setSceneSettingsActive(false)
        else if (state === 'different file') kclManager.path = 'other.kcl'
        else if (state === 'reopened file') {
          const originalPath = kclManager.path
          vi.spyOn(kclManager, 'flushWriteToFile').mockResolvedValue(true)
          for (const path of ['other.kcl', originalPath]) {
            await KclManager.fromFile(
              new File(path, kclManager.textFileIO),
              kclManager.systemDeps,
              kclManager,
              kclManager.code,
              { shouldSyncRustOnOpen: false }
            )
          }
          expect(kclManager.path).toBe(originalPath)
        } else {
          kclManager.systemDeps.projectPath = signal('other-project')
        }
        firstCommand.resolve(null)
        await flushPromises(12)
        expect(mocks.sendSceneCommand).toHaveBeenCalledTimes(1)
        expect(mocks.executeCode).not.toHaveBeenCalled()

        if (state === 'closed' || state === 'inactive') {
          for (const mock of Object.values(mocks)) mock.mockClear()
          const settings = app.settings.get().modeling
          settings.backfaceColor.user = '#123456'
          settings.showScaleGrid.user = !settings.showScaleGrid.current
          settings.highlightEdges.user = !settings.highlightEdges.current
          await flushPromises(12)
          expect(mocks.setDefaultSystemProperties).not.toHaveBeenCalled()
          expect(mocks.setHighlightEdges).not.toHaveBeenCalled()
          expect(mocks.sendSceneCommand).not.toHaveBeenCalled()
          expect(mocks.executeCode).not.toHaveBeenCalled()
        }
      } finally {
        await app.dispose()
      }
    }
  )

  it('restarts subscriptions when a closed manager is reused for another file', async () => {
    const { app, kclManager } = createKclManagerTestHarness()
    try {
      await waitForSettingsIdle(app.settings.actor)
      kclManager.close()
      const settings = app.settings.get()
      settings.textEditor.textWrapping.user = false
      settings.textEditor.blinkingCursor.user = false
      await KclManager.fromFile(
        new File('reopened.kcl', kclManager.textFileIO),
        kclManager.systemDeps,
        kclManager,
        '',
        { shouldSyncRustOnOpen: false }
      )
      expect(lineWrappingCompartment.get(kclManager.editorView.state)).toEqual(
        []
      )
      expect(
        kclManager.editorView.dom.style.getPropertyValue('--cursor-color')
      ).toBe('transparent')
      settings.textEditor.textWrapping.user = true
      expect(lineWrappingCompartment.get(kclManager.editorView.state)).toBe(
        EditorView.lineWrapping
      )
    } finally {
      await app.dispose()
    }
  })
})

describe('KclManager storage checks before sketch insertion', () => {
  async function setup() {
    const { app, kclManager } = createKclManagerTestHarness()
    await waitFor(app.settings.actor, (snapshot) => snapshot.matches('idle'))
    await KclManager.fromFile(
      new File('/project/main.kcl', kclManager.textFileIO),
      kclManager.systemDeps,
      kclManager,
      'width = 1',
      { shouldSyncRustOnOpen: false }
    )
    const schedule = vi
      .spyOn(kclManager, 'scheduleCurrentCodeExecution')
      .mockImplementation(() => {})
    const execute = vi
      .spyOn(kclManager, 'flushPendingEditorExecution')
      .mockResolvedValue()
    return { app, kclManager, schedule, execute }
  }

  it('notifies unsaved-state consumers when the current contents are acknowledged', async () => {
    const { app, kclManager } = await setup()
    const observed: boolean[] = []
    setEditorBuffer(kclManager, 'width = 2')
    const stop = effect(() => {
      observed.push(kclManager.hasUnsavedLocalChanges())
    })
    try {
      expect(observed.at(-1)).toBe(true)
      kclManager.synchronizeCurrentEditorAfterDirectGlobalReplay({
        filePath: kclManager.path,
        nextContent: kclManager.code,
        shouldSyncRust: false,
      })
      expect(observed.at(-1)).toBe(false)
    } finally {
      stop()
      await app.dispose()
    }
  })

  it('preserves the live sketch and its selection when storage is unchanged', async () => {
    const { app, kclManager, schedule, execute } = await setup()
    vi.spyOn(kclManager.textFileIO, 'read').mockResolvedValue('width = 1')
    const send = vi.spyOn(kclManager, 'sendModelingEvent')
    try {
      await kclManager.refreshFileBeforeSketchInsertion()
      expect(schedule).not.toHaveBeenCalled()
      expect(execute).not.toHaveBeenCalled()
      expect(send).not.toHaveBeenCalled()
    } finally {
      await app.dispose()
    }
  })

  it.each(['local', 'cloud'] as const)(
    'uses newer %s contents before generating geometry after a seven-second read',
    async (kind) => {
      const { app, kclManager, schedule, execute } = await setup()
      vi.useFakeTimers()
      const gate = Promise.withResolvers<string>()
      const read = vi
        .spyOn(kclManager.textFileIO, 'read')
        .mockImplementation(() =>
          kind === 'local' ? gate.promise : Promise.resolve('width = 2')
        )
      const write = vi.spyOn(kclManager.textFileIO, 'write')
      const refresh = vi.fn(async () => {
        await gate.promise
      })
      try {
        const ready = kclManager.refreshFileBeforeSketchInsertion(
          kind === 'cloud' ? refresh : undefined
        )
        await vi.advanceTimersByTimeAsync(7_000)
        expect(kclManager.code).toBe('width = 1')
        expect(execute).not.toHaveBeenCalled()
        if (kind === 'cloud') {
          expect(refresh).toHaveBeenCalledOnce()
          expect(read).not.toHaveBeenCalled()
        }
        gate.resolve('width = 2')
        await ready
        expect(kclManager.code).toBe('width = 2')
        expect(kclManager.hasUnsavedLocalChanges()).toBe(false)
        expect(schedule).toHaveBeenCalledWith(false)
        expect(execute).toHaveBeenCalledOnce()
        expect(write).not.toHaveBeenCalled()
      } finally {
        gate.resolve('width = 2')
        await app.dispose()
        vi.useRealTimers()
      }
    }
  )

  it('executes an external local file update while the sketch is already open', async () => {
    const { app, kclManager } = await setup()
    enableSketchSolveEditorExecution(kclManager)
    kclManager.systemDeps.projectPath.value = '/project'
    const update = vi.spyOn(kclManager, 'updateCodeEditor')
    vi.spyOn(kclManager.textFileIO, 'read').mockResolvedValue('width = 2')
    try {
      kclManager.onWatchEvent.at(-1)?.('change', kclManager.path)
      await vi.waitFor(() => expect(kclManager.code).toBe('width = 2'))
      expect(update).toHaveBeenCalledWith(
        'width = 2',
        expect.objectContaining({
          shouldExecute: true,
          shouldWriteToDisk: false,
          shouldResetCamera: false,
        })
      )
    } finally {
      await app.dispose()
    }
  })

  it.each(['local', 'cloud'] as const)(
    'keeps unsaved %s sketch source available while storage is slow',
    async (kind) => {
      const { app, kclManager, schedule } = await setup()
      vi.useFakeTimers()
      const gate = Promise.withResolvers<string>()
      const read = vi
        .spyOn(kclManager.textFileIO, 'read')
        .mockReturnValue(gate.promise)
      const write = vi.spyOn(kclManager.textFileIO, 'write')
      const refresh = vi.fn(async () => {
        await gate.promise
      })
      kclManager.updateCodeEditor('width = 2', {
        shouldExecute: false,
        shouldWriteToDisk: false,
      })
      let ready = false
      const insertion = kclManager
        .refreshFileBeforeSketchInsertion(
          kind === 'cloud' ? refresh : undefined
        )
        .then(() => {
          ready = true
        })
      try {
        await vi.advanceTimersByTimeAsync(7_000)
        expect(ready).toBe(true)
        expect(kclManager.code).toBe('width = 2')
        expect(kclManager.hasUnsavedLocalChanges()).toBe(true)
        expect(read).not.toHaveBeenCalled()
        expect(write).not.toHaveBeenCalled()
        expect(refresh).not.toHaveBeenCalled()
        expect(schedule).not.toHaveBeenCalled()
      } finally {
        gate.resolve('width = 1')
        await insertion.catch(() => undefined)
        await app.dispose()
        vi.useRealTimers()
      }
    }
  )

  it('synchronizes newer text already loaded by a watcher before generating geometry', async () => {
    const { app, kclManager, schedule, execute } = await setup()
    vi.spyOn(kclManager.textFileIO, 'read').mockResolvedValue('width = 2')
    try {
      kclManager.synchronizeCurrentEditorAfterDirectGlobalReplay({
        filePath: kclManager.path,
        nextContent: 'width = 2',
      })
      await kclManager.refreshFileBeforeSketchInsertion()
      expect(schedule).toHaveBeenCalledWith(false)
      expect(execute).toHaveBeenCalledOnce()
    } finally {
      await app.dispose()
    }
  })

  it.each(['local', 'cloud'] as const)(
    'keeps %s sketch insertions responsive and saves only the latest queued contents',
    async (kind) => {
      const { app, kclManager, schedule } = await setup()
      vi.useFakeTimers()
      const firstSave = Promise.withResolvers<undefined>()
      const lastSave = Promise.withResolvers<undefined>()
      let stored = 'width = 1'
      const read = vi
        .spyOn(kclManager.textFileIO, 'read')
        .mockImplementation(async () => stored)
      const write = vi
        .spyOn(kclManager.textFileIO, 'write')
        .mockImplementation(async (_path, code) => {
          await (code === 'width = 2' ? firstSave.promise : lastSave.promise)
          stored = code
        })
      const refresh = vi.fn(async (canApply: () => boolean) => {
        expect(canApply()).toBe(false)
      })
      const saves: Promise<boolean>[] = []
      try {
        setEditorBuffer(kclManager, 'width = 2')
        saves.push(kclManager.flushWriteToFile())
        await vi.advanceTimersByTimeAsync(0)
        expect(write).toHaveBeenCalledOnce()
        setEditorBuffer(kclManager, 'width = 3')
        saves.push(kclManager.flushWriteToFile())
        setEditorBuffer(kclManager, 'width = 4')
        saves.push(kclManager.flushWriteToFile())
        read.mockClear()
        let ready = false
        const insertion = kclManager
          .refreshFileBeforeSketchInsertion(
            kind === 'cloud' ? refresh : undefined
          )
          .then(() => {
            ready = true
          })
        void insertion.catch(() => undefined)
        await vi.advanceTimersByTimeAsync(7_000)
        expect(ready).toBe(true)
        await insertion
        expect(kclManager.code).toBe('width = 4')
        expect(stored).toBe('width = 1')
        expect(read).not.toHaveBeenCalled()
        expect(schedule).not.toHaveBeenCalled()
        expect(write).toHaveBeenCalledOnce()
        firstSave.resolve(undefined)
        await vi.advanceTimersByTimeAsync(0)
        expect(write.mock.calls.map(([, code]) => code)).toEqual([
          'width = 2',
          'width = 4',
        ])
        expect(kclManager.saveState.value).toBe('saving')
        lastSave.resolve(undefined)
        expect(await Promise.all(saves)).toEqual([true, true, true])
        expect(stored).toBe('width = 4')
        expect(kclManager.saveState.value).toBe('saved')
      } finally {
        firstSave.resolve(undefined)
        lastSave.resolve(undefined)
        await Promise.allSettled(saves)
        await app.dispose()
        vi.useRealTimers()
      }
    }
  )

  it('debounces editor commits during an upload instead of saving each click', async () => {
    const { app, kclManager } = await setup()
    vi.useFakeTimers()
    const gate = Promise.withResolvers<undefined>()
    let stored = 'width = 1'
    vi.spyOn(kclManager.textFileIO, 'read').mockImplementation(
      async () => stored
    )
    const write = vi
      .spyOn(kclManager.textFileIO, 'write')
      .mockImplementation(async (_path, code) => {
        await gate.promise
        stored = code
      })
    try {
      setEditorBuffer(kclManager, 'width = 2')
      const first = kclManager.writeToFile()
      await vi.advanceTimersByTimeAsync(EDITOR_SAVE_DEBOUNCE_MS)
      expect(write).toHaveBeenCalledOnce()
      commitEditorBuffer(kclManager, 'width = 3')
      await vi.advanceTimersByTimeAsync(EDITOR_SAVE_DEBOUNCE_MS - 1)
      commitEditorBuffer(kclManager, 'width = 4')
      gate.resolve(undefined)
      await first
      expect(stored).toBe('width = 2')
      await vi.advanceTimersByTimeAsync(EDITOR_SAVE_DEBOUNCE_MS - 1)
      expect(write).toHaveBeenCalledOnce()
      await vi.advanceTimersByTimeAsync(1)
      expect(stored).toBe('width = 4')
      expect(write.mock.calls.map(([, code]) => code)).toEqual([
        'width = 2',
        'width = 4',
      ])
    } finally {
      gate.resolve(undefined)
      await app.dispose()
      vi.useRealTimers()
    }
  })

  it.each(['local', 'cloud'] as const)(
    'buffers quick %s sketch commits without saving the next drag preview',
    async (kind) => {
      const { app, kclManager, schedule } = await setup()
      vi.useFakeTimers()
      let stored = 'width = 1'
      const read = vi
        .spyOn(kclManager.textFileIO, 'read')
        .mockImplementation(async () => stored)
      const write = vi
        .spyOn(kclManager.textFileIO, 'write')
        .mockImplementation(async (_path, code) => {
          stored = code
        })
      const refresh = vi.fn(async () => {})
      try {
        commitEditorBuffer(kclManager, 'width = 2')
        await vi.advanceTimersByTimeAsync(EDITOR_SAVE_DEBOUNCE_MS - 1)
        await kclManager.refreshFileBeforeSketchInsertion(
          kind === 'cloud' ? refresh : undefined
        )
        expect(write).not.toHaveBeenCalled()
        expect(refresh).not.toHaveBeenCalled()
        commitEditorBuffer(kclManager, 'width = 3')
        // Moving the pointer previews the following segment without committing it.
        setEditorBuffer(kclManager, 'width = 4')
        read.mockClear()
        await vi.advanceTimersByTimeAsync(EDITOR_SAVE_DEBOUNCE_MS - 1)
        expect(write).not.toHaveBeenCalled()
        await vi.advanceTimersByTimeAsync(1)
        expect(stored).toBe('width = 3')
        expect(kclManager.code).toBe('width = 4')
        expect(write.mock.calls.map(([, code]) => code)).toEqual(['width = 3'])
        expect(schedule).not.toHaveBeenCalled()
      } finally {
        await app.dispose()
        vi.useRealTimers()
      }
    }
  )

  it('persists the latest committed geometry even while a new drag preview changes the editor', async () => {
    const { app, kclManager } = await setup()
    const gate = Promise.withResolvers<undefined>()
    let stored = 'width = 1'
    vi.spyOn(kclManager.textFileIO, 'read').mockImplementation(
      async () => stored
    )
    const write = vi
      .spyOn(kclManager.textFileIO, 'write')
      .mockImplementation(async (_path, code) => {
        await gate.promise
        stored = code
      })
    try {
      setEditorBuffer(kclManager, 'width = 2')
      const first = kclManager.flushWriteToFile()
      await vi.waitFor(() => expect(write).toHaveBeenCalledOnce())
      setEditorBuffer(kclManager, 'width = 4')
      const latest = kclManager.flushWriteToFile()
      setEditorBuffer(kclManager, 'width = 5')
      gate.resolve(undefined)
      await Promise.all([first, latest])
      expect(stored).toBe('width = 4')
      expect(kclManager.code).toBe('width = 5')
      expect(write.mock.calls.map(([, code]) => code)).toEqual([
        'width = 2',
        'width = 4',
      ])
    } finally {
      gate.resolve(undefined)
      await app.dispose()
    }
  })

  it('discards queued geometry when a cloud conflict adopts the authoritative snapshot', async () => {
    const { app, kclManager } = await setup()
    const gate = Promise.withResolvers<undefined>()
    vi.spyOn(kclManager.textFileIO, 'read').mockResolvedValue('width = 1')
    const write = vi
      .spyOn(kclManager.textFileIO, 'write')
      .mockImplementation(async () => {
        await gate.promise
        kclManager.adoptStorageSnapshot('/project', 'width = 99')
      })
    try {
      setEditorBuffer(kclManager, 'width = 2')
      const first = kclManager.flushWriteToFile()
      await vi.waitFor(() => expect(write).toHaveBeenCalledOnce())
      setEditorBuffer(kclManager, 'width = 3')
      const second = kclManager.flushWriteToFile()
      gate.resolve(undefined)
      await Promise.all([first, second])
      expect(kclManager.code).toBe('width = 99')
      expect(kclManager.hasUnsavedLocalChanges()).toBe(false)
      expect(write).toHaveBeenCalledOnce()
    } finally {
      gate.resolve(undefined)
      await app.dispose()
    }
  })

  it.each(['typing', 'switching', 'closing', 'read failure'] as const)(
    'cancels insertion on %s during the storage check',
    async (change) => {
      const { app, kclManager, schedule, execute } = await setup()
      const gate = Promise.withResolvers<string>()
      const read = vi
        .spyOn(kclManager.textFileIO, 'read')
        .mockReturnValue(gate.promise)
      try {
        const ready = kclManager.refreshFileBeforeSketchInsertion()
        const rejected = expect(ready).rejects.toThrow()
        await vi.waitFor(() => expect(read).toHaveBeenCalledOnce())
        if (change === 'typing') setEditorBuffer(kclManager, 'width = 3')
        else if (change === 'switching') kclManager.path = '/project/other.kcl'
        else if (change === 'closing') kclManager.close()
        if (change === 'read failure') gate.reject(new Error('Read failed'))
        else gate.resolve('width = 2')
        await rejected
        expect(kclManager.code).toBe(
          change === 'typing' ? 'width = 3' : 'width = 1'
        )
        expect(schedule).not.toHaveBeenCalled()
        expect(execute).not.toHaveBeenCalled()
      } finally {
        gate.resolve('width = 2')
        await app.dispose()
      }
    }
  )
})

describe('KclManager deferred editor ownership', () => {
  it('keeps the latest Zookeeper edit pending when an older execution finishes', async () => {
    vi.useFakeTimers()
    const { app, kclManager } = createKclManagerTestHarness()
    const first = Promise.withResolvers<undefined>()
    const execute = vi
      .spyOn(kclManager, 'executeCode')
      .mockResolvedValue(undefined)
      .mockReturnValueOnce(first.promise)
    try {
      kclManager.setEditorAutomaticallyRender(false)
      kclManager.refreshAfterEdit()
      expect(kclManager.hasPendingEditorExecution.peek()).toBe(true)
      await vi.advanceTimersByTimeAsync(1000)
      expect(execute).toHaveBeenCalledOnce()
      expect(kclManager.hasPendingEditorExecution.peek()).toBe(true)

      kclManager.refreshAfterEdit()
      first.resolve(undefined)
      await vi.advanceTimersByTimeAsync(999)
      expect(kclManager.hasPendingEditorExecution.peek()).toBe(true)
      await kclManager.flushPendingEditorExecution()
      expect(execute).toHaveBeenCalledTimes(2)
      expect(kclManager.hasPendingEditorExecution.peek()).toBe(false)
    } finally {
      first.resolve(undefined)
      await app.dispose()
    }
  })

  it.each(['closed', 'different project'])(
    'drops a delayed request after its owner is %s',
    async (state) => {
      vi.useFakeTimers()
      const { app, kclManager } = createKclManagerTestHarness()
      const executeCode = vi
        .spyOn(kclManager, 'executeCode')
        .mockResolvedValue(undefined)
      try {
        kclManager.scheduleCurrentCodeExecution(false)
        await vi.advanceTimersByTimeAsync(999)
        expect(executeCode).not.toHaveBeenCalled()

        if (state === 'closed') kclManager.close()
        else {
          kclManager.systemDeps.projectPath.value = 'other-project'
        }
        expect(kclManager.hasPendingEditorExecution.peek()).toBe(false)
        await vi.advanceTimersByTimeAsync(1)
        await kclManager.flushPendingEditorExecution()
        expect(executeCode).not.toHaveBeenCalled()
      } finally {
        await app.dispose()
      }
    }
  )

  it.each(['source.kcl', 'destination.kcl'])(
    'does not execute an old request after reopening %s without Rust sync',
    async (destination) => {
      const code = '@settings(kclVersion = 3.0)\nx = 2\n'
      const { app, kclManager } = createKclManagerTestHarness(code)
      try {
        kclManager.path = 'source.kcl'
        const ast = await kclManager.safeParse(code)
        if (ast === null)
          throw new Error('Expected the queued file fixture to parse')
        kclManager.engineCommandManager.started = true
        const pending = createDeferred<typeof kclManager.execState>()
        const execute = vi
          .spyOn(kclManager.rustContext, 'execute')
          .mockReturnValueOnce(pending.promise)
        const executeCode = vi
          .spyOn(kclManager, 'executeCode')
          .mockResolvedValue(undefined)
        vi.spyOn(kclManager, 'flushWriteToFile').mockResolvedValue(true)

        const rendering = kclManager.executeAst({ ast, executionId: 7002 })
        await vi.waitFor(() => expect(execute).toHaveBeenCalledOnce())
        kclManager.scheduleCurrentCodeExecution(false)
        await KclManager.fromFile(
          new File(destination, kclManager.textFileIO),
          kclManager.systemDeps,
          kclManager,
          code,
          { shouldSyncRustOnOpen: false }
        )
        expect(kclManager.hasPendingEditorExecution.peek()).toBe(false)
        pending.resolve(kclManager.execState)
        await rendering
        await kclManager.flushPendingEditorExecution()

        expect(executeCode).not.toHaveBeenCalled()
        expect(execute).toHaveBeenCalledOnce()
        expect(kclManager.path).toBe(destination)
        expect(kclManager.code).toBe(code)
      } finally {
        await app.dispose()
      }
    }
  )
})

describe('KclManager delayed artifact publication', () => {
  function setupPublication(artifactGraph: ArtifactGraph) {
    const fixture = createKclManagerTestHarness()
    const { kclManager } = fixture
    kclManager.engineCommandManager.started = true
    const publish = vi
      .spyOn(kclManager.engineCommandManager, 'modelingSend')
      .mockImplementation(() => {})
    vi.spyOn(kclManager, 'defaultPlanes', 'get').mockReturnValue({
      xy: 'xy-plane',
      yz: 'yz-plane',
      xz: 'xz-plane',
      negXy: 'negative-xy',
      negYz: 'negative-yz',
      negXz: 'negative-xz',
    })
    const execute = vi
      .spyOn(kclManager.rustContext, 'execute')
      .mockResolvedValue({ ...kclManager.execState, artifactGraph })
    return { ...fixture, publish, execute }
  }

  it.each([false, true])(
    'retains the 200ms event delay for a populated=%s graph',
    async (populated) => {
      vi.useFakeTimers()
      const graph = populated
        ? createArtifactGraphWithPreviousFileEntry()
        : defaultArtifactGraph()
      const { app, kclManager, publish } = setupPublication(graph)
      try {
        await kclManager.executeAst({ ast: createEmptyAst() })
        expect(kclManager.artifactGraph).toBe(graph)
        expect(publish).not.toHaveBeenCalled()
        await vi.advanceTimersByTimeAsync(199)
        expect(publish).not.toHaveBeenCalled()
        await vi.advanceTimersByTimeAsync(1)
        expect(publish.mock.calls).toEqual([
          [
            {
              type: populated
                ? 'Artifact graph populated'
                : 'Artifact graph emptied',
            },
          ],
          [{ type: 'Artifact graph initialized' }],
        ])
      } finally {
        await app.dispose()
      }
    }
  )

  it.each(['closed', 'different file', 'different project', 'new connection'])(
    'does not publish a delayed graph after its owner has a %s state',
    async (state) => {
      vi.useFakeTimers()
      const { app, kclManager, publish } = setupPublication(
        createArtifactGraphWithPreviousFileEntry()
      )
      try {
        await kclManager.executeAst({ ast: createEmptyAst() })
        if (state === 'closed') kclManager.close()
        else if (state === 'different file') kclManager.path = 'other.kcl'
        else if (state === 'different project') {
          kclManager.systemDeps.projectPath = signal('other-project')
        } else {
          // Constructing a Connection does not open a transport.
          kclManager.engineCommandManager.connection = new Connection({
            url: 'ws://localhost',
            token: '',
            handleOnDataChannelMessage: () => {},
            recordShutdownTrigger: () => false,
            tearDownManager: () => {},
            rejectPendingCommand: () => {},
            handleMessage: () => {},
            getCloudProjectId: () => undefined,
          })
        }
        await vi.advanceTimersByTimeAsync(200)
        expect(publish).not.toHaveBeenCalled()
      } finally {
        await app.dispose()
      }
    }
  )

  it.each([false, true])(
    'publishes only the latest graph update when the same graph is reused=%s',
    async (reuseGraph) => {
      vi.useFakeTimers()
      const graph = createArtifactGraphWithPreviousFileEntry()
      const { app, kclManager, publish, execute } = setupPublication(graph)
      try {
        await kclManager.executeAst({ ast: createEmptyAst() })
        const nextGraph = reuseGraph ? graph : defaultArtifactGraph()
        execute.mockResolvedValue({
          ...kclManager.execState,
          artifactGraph: nextGraph,
        })
        await kclManager.executeAst({ ast: createEmptyAst() })
        await vi.advanceTimersByTimeAsync(200)
        expect(publish.mock.calls).toEqual([
          [
            {
              type: reuseGraph
                ? 'Artifact graph populated'
                : 'Artifact graph emptied',
            },
          ],
          [{ type: 'Artifact graph initialized' }],
        ])
      } finally {
        await app.dispose()
      }
    }
  )
})

describe('KclManager live operation updates', () => {
  it('rebuilds the live sketch after a cloud snapshot instead of leaving stale handles', async () => {
    const { app } = createKclManagerTestHarness()
    const metadata = createProjectForTest('/project')
    metadata.cloudProjectId = 'remote'
    metadata.children = [
      { name: 'main.kcl', path: metadata.default_file, children: null },
    ]
    const read = vi
      .spyOn(app.projectSession.textFileIO, 'read')
      .mockResolvedValue('')
    vi.spyOn(desktop, 'getProjectInfo').mockResolvedValue(metadata)
    try {
      const project = await app.openProject(metadata)
      const editor = await project.openEditor(
        metadata.default_file,
        undefined,
        '',
        false
      )
      project.executingPath = editor.path
      enableSketchSolveEditorExecution(editor)
      read.mockResolvedValue('width = 2')
      const open = vi
        .spyOn(editor.rustContext, 'sendOpenProject')
        .mockResolvedValue()
      const schedule = vi
        .spyOn(editor, 'scheduleCurrentCodeExecution')
        .mockImplementation(() => {})
      const execute = vi
        .spyOn(editor, 'flushPendingEditorExecution')
        .mockResolvedValue()
      const write = vi.spyOn(editor.textFileIO, 'write')
      await project.reloadFilesFromStorage(() => app.project === project)
      expect(editor.code).toBe('width = 2')
      expect(open).toHaveBeenCalledOnce()
      expect(schedule).toHaveBeenCalledWith(false, { updateThumbnail: false })
      expect(execute).toHaveBeenCalledOnce()
      expect(write).not.toHaveBeenCalled()
    } finally {
      await app.dispose()
    }
  })

  it.each([
    { dirty: false, connected: false },
    { dirty: true, connected: false },
    { dirty: false, connected: true },
    { dirty: true, connected: true },
  ])(
    'refreshes cloud contents without rendering through a disconnected engine: %j',
    async ({ dirty, connected }) => {
      const { app } = createKclManagerTestHarness()
      const metadata = createProjectForTest('/project')
      metadata.cloudProjectId = 'remote'
      metadata.children = [
        { name: 'main.kcl', path: metadata.default_file, children: null },
      ]
      const read = vi
        .spyOn(app.projectSession.textFileIO, 'read')
        .mockResolvedValue('')
      const getProjectInfo = vi
        .spyOn(desktop, 'getProjectInfo')
        .mockResolvedValue(metadata)
      const execution = Promise.withResolvers<undefined>()
      try {
        const project = await app.openProject(metadata)
        const editor = await project.openEditor(
          metadata.default_file,
          undefined,
          '',
          false
        )
        project.executingPath = editor.path
        editor.engineCommandManager.connection = {
          disconnectAll: () => {},
          connected,
        } as typeof editor.engineCommandManager.connection
        if (dirty) setEditorBuffer(editor, 'local draft')
        read.mockResolvedValue('downloaded source')
        const write = vi.spyOn(editor.textFileIO, 'write')
        const open = vi
          .spyOn(editor.rustContext, 'sendOpenProject')
          .mockResolvedValue()
        const execute = vi
          .spyOn(editor, 'executeCode')
          .mockReturnValue(execution.promise)
        await project.reloadFilesFromStorage(() => true)
        expect(getProjectInfo).toHaveBeenCalledWith(
          app.fileOperations,
          metadata.path,
          expect.anything(),
          expect.objectContaining({ createMissingEntrypoint: false })
        )
        expect(open).toHaveBeenCalledOnce()
        expect(open).toHaveBeenCalledWith(
          editor.path,
          expect.arrayContaining([
            expect.objectContaining({
              path: editor.path,
              text: dirty ? 'local draft' : 'downloaded source',
            }),
          ])
        )
        expect(editor.code).toBe(dirty ? 'local draft' : 'downloaded source')
        if (connected)
          expect(execute).toHaveBeenCalledWith(editor.code, {
            updateThumbnail: false,
          })
        else expect(execute).not.toHaveBeenCalled()
        expect(write).not.toHaveBeenCalled()
      } finally {
        execution.resolve(undefined)
        getProjectInfo.mockRestore()
        read.mockRestore()
        await app.dispose()
      }
    }
  )

  it.each([
    { cloud: false, localRenderer: false },
    { cloud: true, localRenderer: false },
    { cloud: false, localRenderer: true },
    { cloud: true, localRenderer: true },
  ])(
    'routes generated thumbnails through the project session (cloud: $cloud, local renderer: $localRenderer)',
    async ({ cloud, localRenderer }) => {
      const { app } = createKclManagerTestHarness()
      const originalDirectory = projectFsManager.dir
      const thumbnail = vi
        .spyOn(screenshot, 'createProjectThumbnail')
        .mockImplementation(() => {})
      const read = vi
        .spyOn(app.projectSession.textFileIO, 'read')
        .mockResolvedValue('')
      try {
        const metadata = {
          ...createProjectForTest('/project'),
          cloudProjectId: cloud ? 'remote' : undefined,
        }
        const project = await app.openProject(metadata)
        const editor = await project.openEditor(
          metadata.default_file,
          undefined,
          '@settings(kclVersion = 3.0)\nwidth = 0\n',
          false
        )
        const writeThumbnail = vi.fn(async () => {})
        editor.systemDeps.projectSession = {
          storageFor: (path) => app.projectSession.storageFor(path),
          editorChanged: vi.fn(),
          writeThumbnail,
        }
        projectFsManager.dir = metadata.path
        editor.engineCommandManager.started = true
        vi.spyOn(
          editor.engineCommandManager,
          'geometryOnly',
          'get'
        ).mockReturnValue(localRenderer)
        vi.spyOn(editor.rustContext, 'execute').mockResolvedValue(
          editor.execState
        )
        project.executingPath = editor.path
        if (localRenderer) {
          const renderer = vi.mockObject(LocalRenderer.prototype)
          renderer.isLoadedSceneCurrent.mockReturnValue(true)
          editor.sceneInfra.localRenderer = renderer
        }
        if (cloud) {
          const reopenWithSavedThumbnail = () =>
            KclManager.fromFile(
              new File(editor.path, editor.textFileIO, editor.id),
              {
                ...editor.systemDeps,
                fileOperations: {
                  ...editor.systemDeps.fileOperations,
                  exists: async () => true,
                },
              },
              editor,
              editor.code,
              { shouldSyncRustOnOpen: false }
            )
          await reopenWithSavedThumbnail()
          await editor.executeAst({ ast: createEmptyAst() })
          expect(editor.captureProjectThumbnail).toBeUndefined()
          expect(thumbnail).not.toHaveBeenCalled()

          await reopenWithSavedThumbnail()
          await editor.executeAst({
            ast: createEmptyAst(),
            updateThumbnail: true,
          })
          if (localRenderer)
            editor.captureProjectThumbnail?.(document.createElement('canvas'))
          expect(thumbnail).toHaveBeenCalledOnce()
          thumbnail.mockClear()
        }
        const edit = (code: string) => setEditorBuffer(editor, code)
        const onExecutionDone = vi.fn(() => {
          expect(editor.isExecuting).toBe(false)
        })
        editor.addEventListener('execution-done', onExecutionDone)
        edit('@settings(kclVersion = 3.0)\nwidth = 1\n')
        const framingStarted = Promise.withResolvers<undefined>()
        const framing = Promise.withResolvers<undefined>()
        const frameScene = vi.fn(() => {
          framingStarted.resolve(undefined)
          return framing.promise
        })
        const execution = editor.executeAst({
          ast: createEmptyAst(),
          executionId: 101,
          frameScene,
        })
        try {
          await Promise.race([framingStarted.promise, execution])
          expect(thumbnail).not.toHaveBeenCalled()
          expect(frameScene).toHaveBeenCalledOnce()
        } finally {
          framing.resolve(undefined)
          await execution
        }
        expect(onExecutionDone).toHaveBeenCalledOnce()
        const capture = editor.captureProjectThumbnail
        expect(capture).toEqual(expect.any(Function))
        if (localRenderer) {
          expect(thumbnail).not.toHaveBeenCalled()
          capture?.(document.createElement('canvas'))
        }
        expect(thumbnail).toHaveBeenCalledExactlyOnceWith(
          expect.objectContaining({ writeThumbnail: expect.any(Function) })
        )
        const { isCurrent, writeThumbnail: capturedWriter } =
          thumbnail.mock.calls[0][0]
        const image = new Uint8Array([0, 128, 255])
        await capturedWriter?.(metadata.path, image)
        expect(writeThumbnail).toHaveBeenCalledWith(metadata.path, image)
        expect(isCurrent()).toBe(true)
        thumbnail.mockClear()
        await editor.executeAst({ ast: createEmptyAst() })
        expect(thumbnail).not.toHaveBeenCalled()
        expect(editor.captureProjectThumbnail).toBeUndefined()
        edit('@settings(kclVersion = 3.0)\nwidth = 2\n')
        await editor.executeAst({
          ast: createEmptyAst(),
          updateThumbnail: false,
        })
        expect(thumbnail).not.toHaveBeenCalled()
        expect(editor.captureProjectThumbnail).toBeUndefined()
        editor.path = '/project/other.kcl'
        expect(isCurrent()).toBe(false)
        await editor.executeAst({ ast: createEmptyAst() })
        expect(thumbnail).not.toHaveBeenCalled()
        project.projectIORefSignal.value = {
          ...metadata,
          default_file: editor.path,
        }
        edit('@settings(kclVersion = 3.0)\nwidth = 3\n')
        await editor.executeAst({ ast: createEmptyAst() })
        if (localRenderer)
          editor.captureProjectThumbnail?.(document.createElement('canvas'))
        expect(thumbnail).toHaveBeenCalledOnce()
      } finally {
        projectFsManager.dir = originalDirectory
        thumbnail.mockRestore()
        read.mockRestore()
        await app.dispose()
      }
    }
  )

  it('finishes execution when a live UI publication throws', async () => {
    const { kclManager } = createKclManagerTestHarness()
    const failedLiveOperation = createLiveOperation('failedLive', 0)
    const ignoredLiveOperation = createLiveOperation('ignoredLive', 1)
    const authoritativeOperation = createLiveOperation('authoritative', 2)
    const finalExecState = {
      ...kclManager.execState,
      operations: { map: { 0: [authoritativeOperation] } },
    }
    let executionContinued = false

    const consoleErrorSpy = vi
      .spyOn(console, 'error')
      .mockImplementation(() => {})
    const observeOperations = vi.fn((operations: Operation[]) => {
      if (operations.includes(failedLiveOperation)) {
        throw new Error('live UI publication failed')
      }
    })
    const stop = effect(() => {
      observeOperations(kclManager.operationsByModule.map[0] ?? [])
    })

    kclManager.engineCommandManager.started = true
    vi.spyOn(kclManager.rustContext, 'execute').mockImplementation(
      async (_ast, _settings, _path, callbacks) => {
        callbacks?.onOperation({
          moduleId: 0,
          operation: failedLiveOperation,
          index: 0,
        })
        callbacks?.onOperation({
          moduleId: 0,
          operation: ignoredLiveOperation,
          index: 1,
        })
        executionContinued = true
        return finalExecState
      }
    )

    try {
      await kclManager.executeAst({ ast: createEmptyAst(), executionId: 101 })

      expect(executionContinued).toBe(true)
      expect(kclManager.isExecuting).toBe(false)
      expect(kclManager.operationsByModule).toBe(finalExecState.operations)
      expect(observeOperations).toHaveBeenCalledWith([failedLiveOperation])
      expect(observeOperations).not.toHaveBeenCalledWith(
        expect.arrayContaining([ignoredLiveOperation])
      )
      expect(observeOperations).toHaveBeenLastCalledWith([
        authoritativeOperation,
      ])
      expect(consoleErrorSpy).toHaveBeenCalledWith(
        expect.stringContaining('Live operation updates failed')
      )
    } finally {
      stop()
      consoleErrorSpy.mockRestore()
    }
  })
})

describe('KclManager resolved views', () => {
  let kclManager: KclManager
  let nativeContext: ReturnType<typeof wasmRuntime.createNativeContext>

  beforeEach(async () => {
    const create = wasmRuntime.createNativeContext
    const allocated = Promise.withResolvers<ReturnType<typeof create>>()
    vi.spyOn(wasmRuntime, 'createNativeContext').mockImplementationOnce(
      (...args) => {
        const context = create(...args)
        allocated.resolve(context)
        return context
      }
    )
    ;({ kclManager } = createKclManagerTestHarness())
    nativeContext = await allocated.promise
    // Execution clones carry callbacks; forward outcome stubs to those real instances.
    const clone = nativeContext.cloneWithExecuteCallbacks.bind(nativeContext)
    vi.spyOn(nativeContext, 'cloneWithExecuteCallbacks').mockImplementation(
      (...args) => {
        const context = clone(...args)
        vi.spyOn(context, 'execute').mockImplementation((...executeArgs) =>
          nativeContext.execute.call(context, ...executeArgs)
        )
        vi.spyOn(context, 'executeMock').mockImplementation((...executeArgs) =>
          nativeContext.executeMock.call(context, ...executeArgs)
        )
        return context
      }
    )
    kclManager.engineCommandManager.started = true
    vi.spyOn(
      kclManager.rustContext,
      'waitForAllEngineModelingCommands'
    ).mockResolvedValue(undefined)
  })

  afterEach(() => {
    kclManager.close()
    vi.restoreAllMocks()
  })

  async function executeActualViews(
    namedViews: ResolvedViewBatch,
    delta = createSceneGraphDelta([])
  ) {
    delta.exec_outcome.namedViews = namedViews
    vi.spyOn(nativeContext, 'execute').mockResolvedValueOnce(delta)
    await kclManager.executeAst({ ast: createEmptyAst() })
  }

  function viewArtifact(id: string): Extract<Artifact, { type: 'namedView' }> {
    return {
      id,
      name: id,
      type: 'namedView',
      declaringModuleId: 0,
      camera: {
        look: { type: 'oriented', orientation: 'front' },
        target: null,
        distance: null,
        projection: 'orthographic',
      },
      baseline: 'show',
      showIds: [],
      hideIds: [],
      codeRef: { range: [0, 0, 0], nodePath: { steps: [] }, pathToNode: [] },
    }
  }

  it('leaves edited code unexecuted when pending engine commands lose their connection', async () => {
    const done = vi.fn()
    kclManager.addEventListener(KclManagerEvents.ExecutionDone, done)
    setEditorBuffer(kclManager, 'answer = 42')
    vi.spyOn(nativeContext, 'execute').mockResolvedValueOnce(
      createSceneGraphDelta([])
    )
    vi.spyOn(
      kclManager.rustContext,
      'waitForAllEngineModelingCommands'
    ).mockRejectedValueOnce([
      {
        success: false,
        errors: [
          {
            error_code: 'connection_problem',
            message: 'Socket closed during execution',
          },
        ],
      },
    ])
    await kclManager.executeAst({ ast: createEmptyAst() })
    expect(kclManager.lastSuccessfulCode).not.toBe('answer = 42')
    expect(kclManager.logs).toEqual([])
    expect(done.mock.calls[0][0].detail).toMatchObject({
      successful: false,
      isInterrupted: true,
      hasErrors: false,
    })
  })

  it('notifies renderer consumers only after execution becomes idle', async () => {
    const executionStates: boolean[] = []
    const onComplete = () => executionStates.push(kclManager.isExecuting)
    kclManager.addEventListener(KclManagerEvents.ExecutionDone, onComplete)
    try {
      await executeActualViews(resolvedViews('rendered-object'))
      expect(executionStates).toEqual([false])
    } finally {
      kclManager.removeEventListener(KclManagerEvents.ExecutionDone, onComplete)
    }
  })

  it('stores actual results and replaces them with a resolved empty Default', async () => {
    expect(kclManager.execState.namedViews).toBeNull()
    const first = resolvedViews('first-object')
    await executeActualViews(first)
    expect(kclManager.execState.namedViews?.batch).toBe(first)

    const empty: ResolvedViewBatch = {
      defaultView: {},
      namedViews: [],
      failures: [],
    }
    await executeActualViews(empty)
    expect(kclManager.execState.namedViews?.batch).toBe(empty)
  })

  it('preserves valid results when an individual view produces an error diagnostic', async () => {
    const views = resolvedViews('valid-object')
    views.failures.push({
      artifactId: 'failed-view',
      name: 'Front',
      moduleId: 7,
      sourceRange: [0, 0, 0],
      error: { type: 'missingModulePath', moduleId: 7 },
      message: 'Could not resolve named view Front',
    })
    const delta = createSceneGraphDelta([])
    delta.exec_outcome.namedViews = views
    delta.exec_outcome.issues = [
      {
        message: 'Could not resolve named view Front',
        sourceRange: [0, 0, 0],
        severity: 'Error',
        suggestion: null,
        tag: 'None',
      },
    ]
    vi.spyOn(nativeContext, 'execute').mockResolvedValueOnce(delta)

    await kclManager.executeAst({ ast: createEmptyAst() })

    expect(kclManager.execState.namedViews?.batch).toBe(views)
    expect(kclManager.errors).toEqual([])
  })

  it('publishes the mock graph while preserving a newer actual batch', async () => {
    await executeActualViews(resolvedViews('first-object'))
    const pending = createDeferred<ExecState>()
    const executeMock = vi
      .spyOn(kclManager.rustContext, 'executeMock')
      .mockReturnValueOnce(pending.promise)
    const mockExecution = kclManager.executeAstMock(createEmptyAst())
    await vi.waitFor(() => expect(executeMock).toHaveBeenCalledOnce())

    const latest = resolvedViews('latest-object')
    const actualView = viewArtifact('shared-view')
    const delta = createSceneGraphDelta([])
    delta.exec_outcome.artifactGraph.map[actualView.id] = actualView
    delta.exec_outcome.filenames[0] = {
      type: 'Local',
      value: '/project/actual.kcl',
      original_import_path: null,
    }
    await executeActualViews(latest, delta)
    const stored = kclManager.execState.namedViews
    const mockState = emptyExecState()
    mockState.variables = { updated: { type: 'Bool', value: true } }
    const mockView = { ...actualView, baseline: 'hide' as const }
    mockState.artifactGraph.set(mockView.id, mockView)
    pending.resolve(mockState)
    await mockExecution

    expect(kclManager.execState.namedViews).toBe(stored)
    expect(stored?.batch).toBe(latest)
    expect(stored?.artifacts.get(actualView.id)).toEqual(actualView)
    expect(stored?.filenames).toEqual(delta.exec_outcome.filenames)
    expect(kclManager.variables).toBe(mockState.variables)
    expect(kclManager.execState.artifactGraph.get(mockView.id)).toEqual(
      mockView
    )
  })

  it('clears results on an actual failure and does not restore them from a late mock', async () => {
    await executeActualViews(resolvedViews('old-object'))
    const pending = createDeferred<ExecState>()
    const executeMock = vi
      .spyOn(kclManager.rustContext, 'executeMock')
      .mockReturnValueOnce(pending.promise)
    const mockExecution = kclManager.executeAstMock(createEmptyAst())
    await vi.waitFor(() => expect(executeMock).toHaveBeenCalledOnce())

    const partialView = viewArtifact('partial-view')
    const failure = engineExecutionError()
    failure.artifactGraph.map[partialView.id] = partialView
    vi.spyOn(nativeContext, 'execute').mockRejectedValueOnce(failure)
    await kclManager.executeAst({ ast: createEmptyAst() })
    expect(kclManager.execState.namedViews).toBeNull()
    expect(kclManager.execState.artifactGraph.get(partialView.id)).toEqual(
      partialView
    )

    pending.resolve(emptyExecState())
    await mockExecution
    expect(kclManager.execState.namedViews).toBeNull()
  })

  it('shows parser and execution errors in Logs and clears them after a successful run', async () => {
    const syntaxError = '@settings(kclVersion = 3.0)\nanswer = ('
    const failureVisibleAtPublication = vi.fn()
    const stopObserving = kclManager.diagnosticsSignal.subscribe(
      (diagnostics) => {
        if (diagnostics.some(({ severity }) => severity === 'error')) {
          failureVisibleAtPublication(kclManager.hasErrors())
        }
      }
    )
    try {
      expect(await kclManager.safeParse(syntaxError)).toBeNull()
      expect(failureVisibleAtPublication).toHaveBeenCalledWith(true)
      expect(failureVisibleAtPublication).not.toHaveBeenCalledWith(false)
    } finally {
      stopObserving()
    }
    expect(kclManager.logsSignal.peek()).toEqual([
      expect.stringMatching(/Unexpected end of file/),
    ])

    const ast = await kclManager.safeParse(
      '@settings(kclVersion = 3.0)\nanswer = 42'
    )
    if (!ast) return expect.fail('Expected valid KCL to parse')
    vi.spyOn(nativeContext, 'execute').mockRejectedValueOnce(
      engineExecutionError()
    )
    await kclManager.executeAst({ ast })
    expect(kclManager.logsSignal.peek()).toEqual(['Engine execution failed'])

    await executeActualViews(resolvedViews('valid-object'))
    expect(kclManager.logsSignal.peek()).toEqual([])
  })

  it('puts successful execution warnings in Logs until the next run', async () => {
    const delta = createSceneGraphDelta([])
    delta.exec_outcome.issues = [
      {
        message: 'The value has unknown units',
        sourceRange: [0, 0, 0],
        severity: 'Warning',
        suggestion: null,
        tag: 'None',
      },
      {
        message: 'A non-warning diagnostic',
        sourceRange: [0, 0, 0],
        severity: 'Error',
        suggestion: null,
        tag: 'None',
      },
    ]
    vi.spyOn(nativeContext, 'execute').mockResolvedValueOnce(delta)

    await kclManager.executeAst({ ast: createEmptyAst() })
    expect(kclManager.logsSignal.peek()).toEqual([
      'The value has unknown units',
    ])

    await executeActualViews(resolvedViews('rendered-object'))
    expect(kclManager.logsSignal.peek()).toEqual([])
  })

  it('does not invalidate actual results when mock execution fails', async () => {
    const views = resolvedViews('existing-object')
    await executeActualViews(views)
    const invalidate = vi.spyOn(
      kclManager.rustContext.namedViewsInvalidated,
      'dispatch'
    )
    vi.spyOn(nativeContext, 'executeMock').mockRejectedValueOnce(
      engineExecutionError()
    )

    await kclManager.executeAstMock(createEmptyAst())

    expect(kclManager.execState.namedViews?.batch).toBe(views)
    expect(invalidate).not.toHaveBeenCalled()
  })

  it('does not accept a cancelled actual execution', async () => {
    const previous = resolvedViews('previous-object')
    await executeActualViews(previous)
    const pending = createDeferred<SceneGraphDelta>()
    const execute = vi
      .spyOn(nativeContext, 'execute')
      .mockClear()
      .mockReturnValueOnce(pending.promise)
    const execution = kclManager.executeAst({
      ast: createEmptyAst(),
      executionId: 123,
    })
    await vi.waitFor(() => expect(execute).toHaveBeenCalledOnce())
    kclManager.cancelAllExecutions()
    const delta = createSceneGraphDelta([])
    delta.exec_outcome.namedViews = resolvedViews('cancelled-object')
    pending.resolve(delta)
    await execution

    expect(kclManager.execState.namedViews?.batch).toBe(previous)
  })

  it('distinguishes actual Sketch Solve results from outcomes without a batch', async () => {
    const previous = resolvedViews('previous-object')
    await executeActualViews(previous)
    const stored = kclManager.execState.namedViews
    const delta = createSceneGraphDelta([])
    const sketchView = viewArtifact('sketch-view')
    delta.exec_outcome.artifactGraph.map[sketchView.id] = sketchView
    delta.invalidates_ids = true
    kclManager.syncSketchSolveOutcome('', delta, {
      refreshLintDiagnostics: false,
    })
    expect(kclManager.execState.namedViews).toBe(stored)
    expect(stored?.batch).toBe(previous)
    expect(stored?.artifacts.size).toBe(0)
    expect(kclManager.execState.artifactGraph.get(sketchView.id)).toEqual(
      sketchView
    )

    const latest = resolvedViews('latest-object')
    delta.exec_outcome.namedViews = latest
    kclManager.syncSketchSolveOutcome('', delta, {
      refreshLintDiagnostics: false,
    })
    expect(kclManager.execState.namedViews?.batch).toBe(latest)
    expect(
      kclManager.execState.namedViews?.artifacts.get(sketchView.id)
    ).toEqual(sketchView)

    kclManager.rustContext.namedViewsInvalidated.dispatch()
    delta.exec_outcome.namedViews = null
    kclManager.syncSketchSolveOutcome('', delta, {
      refreshLintDiagnostics: false,
    })
    expect(kclManager.execState.namedViews).toBeNull()
  })

  it('clears results when program synchronization reports execution failure', async () => {
    await executeActualViews(resolvedViews('old-object'))
    vi.spyOn(nativeContext, 'hack_set_program').mockResolvedValueOnce({
      type: 'ExecFailure',
      error: engineExecutionError(),
    })

    const result = await kclManager.rustContext.hackSetProgram(
      createEmptyAst(),
      {}
    )

    expect(result.type).toBe('ExecFailure')
    expect(kclManager.execState.namedViews).toBeNull()
  })

  it.each([
    'program synchronization',
    'sketch creation',
    'sketch deletion',
    'sketch exit',
  ])('clears results when %s rejects', async (operation) => {
    await executeActualViews(resolvedViews('old-object'))
    let execution: Promise<unknown>
    if (operation === 'program synchronization') {
      vi.spyOn(nativeContext, 'hack_set_program').mockRejectedValueOnce(
        engineExecutionError()
      )
      execution = kclManager.rustContext.hackSetProgram(createEmptyAst(), {})
    } else if (operation === 'sketch creation') {
      vi.spyOn(nativeContext, 'new_sketch').mockRejectedValueOnce(
        engineExecutionError()
      )
      execution = kclManager.rustContext.newSketch(0, 0, 0, {
        on: { default: 'xy' },
      })
    } else if (operation === 'sketch deletion') {
      vi.spyOn(nativeContext, 'delete_sketch').mockRejectedValueOnce(
        engineExecutionError()
      )
      execution = kclManager.rustContext.deleteSketch(0, 1, {})
    } else {
      vi.spyOn(nativeContext, 'exit_sketch').mockRejectedValueOnce(
        engineExecutionError()
      )
      execution = kclManager.rustContext.exitSketch(0, 1)
    }

    await expect(execution).rejects.toMatchObject({ kind: 'engine' })
    expect(kclManager.execState.namedViews).toBeNull()
  })

  it.each(['program synchronization', 'sketch creation'])(
    'clears results when %s returns unusable checkpoint metadata',
    async (operation) => {
      await executeActualViews(resolvedViews('old-object'))
      const delta = createSceneGraphDelta([])
      const checkpointId = BigInt(Number.MAX_SAFE_INTEGER) + 1n
      let execution: Promise<unknown>
      if (operation === 'program synchronization') {
        vi.spyOn(nativeContext, 'hack_set_program').mockResolvedValueOnce({
          type: 'Success',
          execOutcome: delta.exec_outcome,
          sceneGraph: delta.new_graph,
          checkpointId,
        })
        execution = kclManager.rustContext.hackSetProgram(createEmptyAst(), {})
      } else {
        vi.spyOn(nativeContext, 'new_sketch').mockResolvedValueOnce({
          sourceDelta: { text: '' },
          sceneGraphDelta: delta,
          sketchId: 1,
          checkpointId,
        })
        execution = kclManager.rustContext.newSketch(0, 0, 0, {
          on: { default: 'xy' },
        })
      }

      await expect(execution).rejects.toThrow('outside the safe integer range')
      expect(kclManager.execState.namedViews).toBeNull()
    }
  )

  it('clears results when a project is opened', async () => {
    await executeActualViews(resolvedViews('old-project-object'))
    vi.spyOn(nativeContext, 'open_project').mockResolvedValueOnce(undefined)

    await kclManager.rustContext.sendOpenProject(null, [])

    expect(kclManager.execState.namedViews).toBeNull()
  })

  it('clears results and removes its invalidation listener when closed', async () => {
    await executeActualViews(resolvedViews('old-object'))
    const observer = vi.fn()
    const stopObserving = kclManager.execStateSignal.subscribe(observer)

    kclManager.close()
    expect(kclManager.execState.namedViews).toBeNull()
    observer.mockClear()
    kclManager.rustContext.namedViewsInvalidated.dispatch()
    expect(observer).not.toHaveBeenCalled()
    stopObserving()
  })

  it('resumes invalidation when a closed manager is reused for another file', async () => {
    await executeActualViews(resolvedViews('old-file-object'))
    kclManager.close()
    await KclManager.fromFile(
      new File('reopened.kcl', kclManager.textFileIO),
      kclManager.systemDeps,
      kclManager,
      '',
      { shouldSyncRustOnOpen: false }
    )
    expect(kclManager.execState.namedViews).toBeNull()
    await executeActualViews(resolvedViews('new-file-object'))

    kclManager.rustContext.namedViewsInvalidated.dispatch()

    expect(kclManager.execState.namedViews).toBeNull()
  })
})

describe('KclManager sketch outcomes', () => {
  it('withholds source during sketch editing and forwards the editor buffer on exit', async () => {
    const input = await buildModelingMachineInput()
    const { kclManager, rustContext, engineCommandManager } = input
    const context = generateModelingMachineDefaultContext(input)
    const code = '@settings(kclVersion = 3.0)\nsketch001 = sketch(on = XY) {}\n'
    setEditorBuffer(kclManager, code)
    engineCommandManager.started = true
    const execute = vi
      .spyOn(rustContext, 'execute')
      .mockResolvedValue(emptyExecState())

    for (const sketchSolveMode of ['active', 'exiting'] as const) {
      kclManager.modelingState = modelingMachine.resolveState({
        value: { sketchSolveMode },
        context,
      })
      await kclManager.executeCode()
    }

    expect(execute.mock.calls.map((call) => call[4])).toEqual([undefined, code])
  })

  it('resolves a new sketch name without executing the editor code', async () => {
    const { kclManager } = createKclManagerTestHarness()
    try {
      const instance = await kclManager.wasmInstancePromise
      await vi.waitFor(() =>
        expect(kclManager.kclProgramVersionSignal.value).not.toBeNull()
      )
      const code =
        '@settings(kclVersion = 3.0)\nsketch001 = sketch(on = XY) {}\n'
      const operation: Operation = {
        type: 'GroupBegin',
        group: { type: 'SketchBlock', sketchId: 1 },
        sourceRange: [code.indexOf('sketch(on'), code.indexOf('}') + 1, 0],
        nodePath: {
          steps: [
            { type: 'ProgramBodyItem', index: 0 },
            { type: 'VariableDeclarationDeclaration' },
            { type: 'VariableDeclarationInit' },
          ],
        },
      }
      const delta = createSceneGraphDelta([])
      delta.exec_outcome.operations.map[0] = [operation, { type: 'GroupEnd' }]

      expect(kclManager.ast.body).toHaveLength(0)
      setEditorBuffer(kclManager, code)
      kclManager.syncSketchSolveOutcome(code, delta, {
        refreshLintDiagnostics: false,
      })

      await vi.waitFor(() =>
        expect(
          getOperationVariableName(operation, kclManager.ast, instance)
        ).toBe('sketch001')
      )
      expect(kclManager.variables).toEqual({})
    } finally {
      kclManager.close()
    }
  })
})

describe('KclManager file switching', () => {
  it('clears previous-file operations and artifacts while the next file executes', () => {
    const { kclManager } = createKclManagerTestHarness()
    const previousOperation = createLiveOperation('previousFileOperation', 0)
    const previousArtifactGraph = createArtifactGraphWithPreviousFileEntry()
    const previousExecState = {
      ...emptyExecState(),
      namedViews: {
        batch: resolvedViews('previous-file-object'),
        artifacts: new Map(),
        filenames: {},
      },
      artifactGraph: previousArtifactGraph,
      operations: { map: { 0: [previousOperation] } },
    }

    ;(kclManager as unknown as ExecStateTestApi).execState = previousExecState
    kclManager.lastSuccessfulOperations = previousExecState.operations
    kclManager.lastSuccessfulVariables = { stale: true } as never
    kclManager.artifactGraph = previousArtifactGraph
    kclManager.editorView.dispatch({
      effects: [setArtifactGraphEffect.of(previousArtifactGraph)],
    })

    expect(kclManager.operationsByModule).toStrictEqual(
      previousExecState.operations
    )
    expect(kclManager.artifactGraph.size).toBe(1)
    const previousEditorArtifactGraph = kclManager.editorView.state.field(
      artifactGraphField,
      false
    )
    if (previousEditorArtifactGraph) {
      expect(previousEditorArtifactGraph.size).toBe(1)
    }

    kclManager.resetForFileSwitch()

    expect(kclManager.execState.namedViews).toBeNull()
    expect(kclManager.operationsByModule).toStrictEqual(
      emptyExecState().operations
    )
    expect(kclManager.lastSuccessfulOperations).toStrictEqual(
      emptyExecState().operations
    )
    expect(kclManager.lastSuccessfulVariables).toStrictEqual({})
    expect(kclManager.artifactGraph.size).toBe(0)
    expect(kclManager.artifactIndex).toStrictEqual([])
    const clearedEditorArtifactGraph = kclManager.editorView.state.field(
      artifactGraphField,
      false
    )
    if (clearedEditorArtifactGraph) {
      expect(clearedEditorArtifactGraph.size).toBe(0)
    }
  })
})

describe('KclManager hover highlights', () => {
  it('drops stale ranges after the editor is cleared', async () => {
    const { app, kclManager } = createKclManagerTestHarness('x = 1')
    try {
      kclManager.setHighlightRange([[4, 8, 0]])
      expect(kclManager.highlightRange).toEqual([[4, 5]])

      setEditorBuffer(kclManager, '')
      kclManager.setHighlightRange([[233, 248, 0]])
      expect(kclManager.highlightRange).toEqual([])
      kclManager.clearLocalHistory()

      kclManager.setHighlightRange([[3040, 3055, 0]])
      expect(kclManager.highlightRange).toEqual([])
      kclManager.registerHotkey('Mod-Shift-F12', vi.fn())
    } finally {
      kclManager.close()
      await app.dispose()
    }
  })
})

describe('KclManager diagnostics', () => {
  it.each([
    { cloud: false, returnToOriginal: false },
    { cloud: true, returnToOriginal: false },
    { cloud: false, returnToOriginal: true },
    { cloud: true, returnToOriginal: true },
  ])(
    'ignores a late missing-import error (cloud: $cloud, return to original file: $returnToOriginal)',
    async ({ cloud, returnToOriginal }) => {
      vi.useFakeTimers()
      const mainCode =
        '@settings(kclVersion = 3.0)\nimport value from "deleted.kcl"\n'
      const healthyCode =
        '@settings(kclVersion = 3.0)\nexport healthyValue = 23\n'
      const { app, kclManager } = createKclManagerTestHarness(mainCode)
      const root = cloud ? '/__zoo_cloud__/project' : '/project'
      kclManager.path = `${root}/main.kcl`
      const pendingError = Promise.withResolvers<undefined>()
      const state = emptyExecState()
      const missingImport = new KCLError(
        'io',
        `could not find file ${root}/deleted.kcl`,
        [0, 1, 0],
        [],
        [],
        state.variables,
        state.operations,
        state.artifactGraph,
        {},
        null
      )
      kclManager.engineCommandManager.started = true
      vi.spyOn(kclManager.textFileIO, 'read').mockResolvedValue(healthyCode)
      vi.spyOn(kclManager, 'flushWriteToFile').mockResolvedValue(true)
      vi.spyOn(
        kclManager.rustContext,
        'waitForAllEngineModelingCommands'
      ).mockResolvedValue(undefined)
      const execute = vi
        .spyOn(kclManager.rustContext, 'execute')
        .mockImplementationOnce(async () => {
          await pendingError.promise
          return Promise.reject(missingImport)
        })
        .mockResolvedValue(state)
      const oldExecution = kclManager.executeAst({ ast: createEmptyAst() })
      try {
        await vi.waitFor(() => expect(execute).toHaveBeenCalledOnce())
        await KclManager.fromFile(
          new File(`${root}/healthy.kcl`, kclManager.textFileIO, 2),
          kclManager.systemDeps,
          kclManager,
          undefined,
          { shouldSyncRustOnOpen: false }
        )
        if (returnToOriginal)
          await KclManager.fromFile(
            new File(`${root}/main.kcl`, kclManager.textFileIO, 1),
            kclManager.systemDeps,
            kclManager,
            undefined,
            { shouldSyncRustOnOpen: false }
          )
        const ast = await kclManager.safeParse(healthyCode)
        if (!ast) throw new Error('Expected healthy module to parse')
        await kclManager.executeAst({ ast })
        expect(kclManager.diagnostics).toEqual([])
        await vi.advanceTimersByTimeAsync(7_000)
        pendingError.resolve(undefined)
        await oldExecution
        expect(kclManager.path).toBe(
          `${root}/${returnToOriginal ? 'main' : 'healthy'}.kcl`
        )
        expect(kclManager.diagnostics).toEqual([])
      } finally {
        pendingError.resolve(undefined)
        await oldExecution
        await app.dispose()
        vi.useRealTimers()
      }
    }
  )
  it.each([false, true])(
    'saves local edits without an engine and blocks offline cloud edits (cloud: %s)',
    async (cloud) => {
      vi.useFakeTimers()
      const originalFs = { ...fsZds }
      Object.assign(fsZds, {
        resolve: posix.resolve.bind(posix),
        join: posix.join.bind(posix),
        relative: posix.relative.bind(posix),
        extname: posix.extname.bind(posix),
        basename: posix.basename.bind(posix),
        dirname: posix.dirname.bind(posix),
        sep: posix.sep,
      })
      const { app, kclManager } = createKclManagerTestHarness()
      const root = cloud
        ? app.registry.required(cloudStorageService).pathFor('remote')
        : '/project'
      const path = `${root}/main.kcl`
      const base = '@settings(kclVersion = 3.0)\n'
      kclManager.systemDeps.projectSession = app.projectSession
      kclManager.path = path
      kclManager.systemDeps.project = signal(
        createProjectForTest(root, {
          cloudProjectId: cloud ? 'remote' : undefined,
        })
      )
      kclManager.synchronizeCurrentEditorAfterDirectGlobalReplay({
        filePath: path,
        nextContent: base,
        shouldSyncRust: false,
      })
      kclManager.engineCommandManager.started = false
      let disk = base
      vi.spyOn(kclManager.textFileIO, 'read').mockImplementation(
        async () => disk
      )
      const write = vi
        .spyOn(kclManager, 'write')
        .mockImplementation(async (code) => {
          disk = code
        })
      const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
      try {
        window.dispatchEvent(new Event('offline'))
        await vi.advanceTimersByTimeAsync(7_000)
        kclManager.editorView.dispatch({
          changes: { from: base.length, insert: '// disconnected edit\n' },
        })
        await vi.advanceTimersByTimeAsync(1_500)
        expect(kclManager.code).toBe(
          cloud ? base : `${base}// disconnected edit\n`
        )
        expect(disk).toBe(kclManager.code)
        expect(write).toHaveBeenCalledTimes(cloud ? 0 : 1)
        if (cloud) {
          kclManager.updateCodeEditor(`${base}// command edit\n`)
          expect(kclManager.code).toBe(base)
        }
        online.mockReturnValue(true)
        window.dispatchEvent(new Event('online'))
        const current = kclManager.code
        kclManager.editorView.dispatch({
          changes: { from: current.length, insert: '// online edit\n' },
        })
        await vi.advanceTimersByTimeAsync(1_500)
        expect(disk).toBe(`${current}// online edit\n`)
        expect(kclManager.hasUnsavedLocalChanges()).toBe(false)
      } finally {
        online.mockRestore()
        await app.dispose()
        Object.assign(fsZds, originalFs)
      }
    }
  )
  // Compare the diagnostic data exactly; renderMessage only changes its display.
  const withoutRenderMessage = (diagnostics: Diagnostic[]) =>
    diagnostics.map((diagnostic) => {
      const data = { ...diagnostic }
      delete data.renderMessage
      return data
    })

  it('filters out duplicated diagnostics', () => {
    const { kclManager } = createKclManagerTestHarness()

    const duplicatedDiagnostics: Diagnostic[] = [
      {
        from: 2,
        to: 10,
        severity: 'hint',
        message: 'my cool message',
      },
      {
        from: 2,
        to: 10,
        severity: 'hint',
        message: 'my cool message',
      },
      {
        from: 2,
        to: 10,
        severity: 'hint',
        message: 'my cool message',
      },
    ]

    expect(
      kclManager.makeUniqueDiagnostics(duplicatedDiagnostics)
    ).toStrictEqual([duplicatedDiagnostics[0]])
  })

  it('filters duplicated diagnostics while preserving distinct ones', () => {
    const { kclManager } = createKclManagerTestHarness()

    const duplicatedDiagnostics: Diagnostic[] = [
      {
        from: 0,
        to: 10,
        severity: 'hint',
        message: 'my cool message',
      },
      {
        from: 0,
        to: 10,
        severity: 'hint',
        message: 'my cool message',
      },
      {
        from: 88,
        to: 99,
        severity: 'hint',
        message: 'my super cool message',
      },
    ]

    expect(
      kclManager.makeUniqueDiagnostics(duplicatedDiagnostics)
    ).toStrictEqual([duplicatedDiagnostics[0], duplicatedDiagnostics[2]])
  })

  it('filters out diagnostics whose ranges are outside the current document', () => {
    const { kclManager } = createKclManagerTestHarness('abcd')
    const dispatchSpy = vi.spyOn(kclManager.editorView, 'dispatch')

    const validDiagnostic = createDiagnostic(0, 2, 'valid')
    const staleDiagnostic = createDiagnostic(3, 5, 'stale')

    kclManager.setDiagnostics([validDiagnostic, staleDiagnostic])

    expect(
      withoutRenderMessage(
        getLatestDispatchedDiagnostics(dispatchSpy.mock.calls)
      )
    ).toEqual([validDiagnostic])
  })

  it('renders Markdown in dispatched diagnostic messages', () => {
    const { kclManager } = createKclManagerTestHarness('abcd')
    const dispatchSpy = vi.spyOn(kclManager.editorView, 'dispatch')

    kclManager.setDiagnostics([
      createDiagnostic(0, 2, 'Use `circle`: https://zoo.dev/docs'),
    ])

    const [diagnostic] = getLatestDispatchedDiagnostics(dispatchSpy.mock.calls)
    const view = diagnostic.renderMessage?.(kclManager.editorView)
    expect(view).toBeInstanceOf(HTMLElement)
    if (!(view instanceof HTMLElement)) return
    expect(view.querySelector('code')?.textContent).toBe('circle')
    expect(view.querySelector('a')?.getAttribute('href')).toBe(
      'https://zoo.dev/docs'
    )
  })

  it('drops stale diagnostics after deleting code while diagnostics are present', () => {
    const { kclManager } = createKclManagerTestHarness('0123456789')
    const dispatchSpy = vi.spyOn(kclManager.editorView, 'dispatch')

    const baseDiagnostic = createDiagnostic(0, 2, 'base diagnostic')
    const staleBaseDiagnostic = createDiagnostic(8, 10, 'stale base diagnostic')
    const sketchSolveDiagnostic = createDiagnostic(
      2,
      3,
      'sketch solve diagnostic'
    )
    const staleSketchSolveDiagnostic = createDiagnostic(
      7,
      9,
      'stale sketch solve diagnostic'
    )

    kclManager.diagnostics = [baseDiagnostic, staleBaseDiagnostic]
    kclManager.setSketchSolveDiagnostics([
      sketchSolveDiagnostic,
      staleSketchSolveDiagnostic,
    ])

    expect(() =>
      kclManager.updateCodeEditor('012', {
        shouldExecute: false,
        shouldWriteToDisk: false,
        shouldResetCamera: false,
      })
    ).not.toThrow()

    expect(
      withoutRenderMessage(
        getLatestDispatchedDiagnostics(dispatchSpy.mock.calls)
      )
    ).toEqual([baseDiagnostic, sketchSolveDiagnostic])
  })

  it('deduplicates identical diagnostics across base and sketch-solve layers', () => {
    const { kclManager } = createKclManagerTestHarness('abcdef')
    const dispatchSpy = vi.spyOn(kclManager.editorView, 'dispatch')

    const duplicateDiagnostic = createDiagnostic(1, 4, 'duplicate')

    kclManager.diagnostics = [duplicateDiagnostic]
    kclManager.setSketchSolveDiagnostics([duplicateDiagnostic])

    expect(
      withoutRenderMessage(
        getLatestDispatchedDiagnostics(dispatchSpy.mock.calls)
      )
    ).toEqual([duplicateDiagnostic])
  })

  it('clears sketch-solve diagnostics without persisting them into the base diagnostics layer', () => {
    const { kclManager } = createKclManagerTestHarness('abcdef')
    const dispatchSpy = vi.spyOn(kclManager.editorView, 'dispatch')

    const baseDiagnostic = createDiagnostic(0, 2, 'base diagnostic')
    const sketchSolveDiagnostic = createDiagnostic(
      2,
      4,
      'sketch solve diagnostic'
    )

    kclManager.diagnostics = [baseDiagnostic]
    kclManager.setSketchSolveDiagnostics([sketchSolveDiagnostic])
    kclManager.setSketchSolveDiagnostics([])

    expect(
      withoutRenderMessage(
        getLatestDispatchedDiagnostics(dispatchSpy.mock.calls)
      )
    ).toEqual([baseDiagnostic])
  })

  it('writes to file when the code is unchanged and shouldWriteToDisk is true', () => {
    const { kclManager } = createKclManagerTestHarness('persist me')
    const writeToFileSpy = vi
      .spyOn(kclManager, 'writeToFile')
      .mockResolvedValue(undefined)

    const currentCode = kclManager.code
    kclManager.updateCodeEditor(currentCode, {
      shouldWriteToDisk: true,
      shouldExecute: false,
      shouldResetCamera: false,
    })

    expect(writeToFileSpy).toHaveBeenCalledWith(currentCode, undefined, {
      suppressConflictToast: true,
    })
  })

  it('writes to file for same-code sketch checkpoint commits', () => {
    const previewCode = 'drag preview source'
    const { kclManager } = createKclManagerTestHarness(previewCode)
    const writeToFileSpy = vi
      .spyOn(kclManager, 'writeToFile')
      .mockResolvedValue(undefined)
    ;(kclManager as any).lastCommittedCode = 'source before drag'
    ;(kclManager as any).lastCommittedSketchCheckpointId = 2

    kclManager.updateCodeEditor(
      previewCode,
      {
        shouldExecute: false,
        shouldWriteToDisk: true,
        shouldResetCamera: false,
      },
      {
        sketchCheckpointId: 3,
      }
    )

    expect(writeToFileSpy).toHaveBeenCalledWith(previewCode, undefined, {
      suppressConflictToast: true,
    })
  })

  it('does not write to file when the code is unchanged and shouldWriteToDisk is false', () => {
    const { kclManager } = createKclManagerTestHarness('persist me')
    const writeToFileSpy = vi
      .spyOn(kclManager, 'writeToFile')
      .mockResolvedValue(undefined)

    const currentCode = kclManager.code
    kclManager.updateCodeEditor(currentCode, {
      shouldWriteToDisk: false,
      shouldExecute: false,
      shouldResetCamera: false,
    })

    expect(writeToFileSpy).not.toHaveBeenCalled()
  })

  it('does not implicitly autosave programmatic editor updates when shouldWriteToDisk is false', () => {
    const { kclManager } = createKclManagerTestHarness('persist me')
    const writeToFileSpy = vi
      .spyOn(kclManager, 'writeToFile')
      .mockResolvedValue(undefined)

    kclManager.engineCommandManager.started = true

    kclManager.updateCodeEditor('changed programmatically', {
      shouldWriteToDisk: false,
      shouldExecute: false,
      shouldResetCamera: false,
    })

    expect(writeToFileSpy).not.toHaveBeenCalled()
  })

  it('debounces repeated direct editor edits down to one execution of the latest code', async () => {
    vi.useFakeTimers()

    const { kclManager } = createKclManagerTestHarness('a')
    const executeCodeSpy = vi
      .spyOn(kclManager, 'executeCode')
      .mockResolvedValue(undefined)

    kclManager.engineCommandManager.started = false
    kclManager.engineCommandManager.connection = {
      disconnectAll: () => {},
      connected: true,
    } as any

    kclManager.editorView.dispatch({
      changes: { from: 1, to: 1, insert: 'b' },
    })
    kclManager.editorView.dispatch({
      changes: { from: 2, to: 2, insert: 'c' },
    })

    expect(kclManager.code).toBe('abc')
    expect(executeCodeSpy).not.toHaveBeenCalled()
    expect(kclManager.hasPendingEditorExecution.peek()).toBe(true)
    kclManager.setEditorAutomaticallyRender(false)
    expect(kclManager.hasPendingEditorExecution.peek()).toBe(false)
    kclManager.setEditorAutomaticallyRender(true)
    expect(kclManager.hasPendingEditorExecution.peek()).toBe(true)

    await vi.advanceTimersByTimeAsync(999)
    expect(executeCodeSpy).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(1)
    expect(executeCodeSpy).toHaveBeenCalledTimes(1)
    expect(executeCodeSpy).toHaveBeenCalledWith('abc', {})
  })

  it('coalesces scheduled project reloads and executes with automatic rendering disabled', async () => {
    vi.useFakeTimers()

    const { kclManager } = createKclManagerTestHarness('first')
    const executeCodeSpy = vi
      .spyOn(kclManager, 'executeCode')
      .mockResolvedValue(undefined)
    kclManager.setEditorAutomaticallyRender(false)

    kclManager.scheduleCurrentCodeExecution(false)
    kclManager.updateCodeEditor('latest', {
      shouldExecute: false,
      shouldResetCamera: false,
      shouldWriteToDisk: false,
    })
    kclManager.scheduleCurrentCodeExecution(false, { updateThumbnail: false })

    await vi.advanceTimersByTimeAsync(999)
    expect(executeCodeSpy).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(1)
    expect(executeCodeSpy).toHaveBeenCalledExactlyOnceWith('latest', {
      updateThumbnail: false,
    })
  })

  it.each(['height = 10', 'height = ('])(
    'discards the pending parse of "%s" after a programmatic file update',
    async (source) => {
      vi.spyOn(UserFeatures, 'waitForUserFeaturesSettled').mockResolvedValue(
        undefined
      )
      const prefix = '@settings(kclVersion = 3.0)\n'
      const { app, kclManager } = createKclManagerTestHarness(prefix + source)
      try {
        const instance = await kclManager.wasmInstancePromise
        kclManager.engineCommandManager.started = true
        const started = Promise.withResolvers<undefined>()
        const finish = Promise.withResolvers<undefined>()
        vi.spyOn(
          kclManager.rustContext,
          'parseForExecution'
        ).mockImplementationOnce(async (code) => {
          started.resolve(undefined)
          await finish.promise
          return parse(code, instance)
        })
        const execute = vi
          .spyOn(kclManager, 'executeAst')
          .mockResolvedValue(undefined)
        const oldRun = kclManager.executeCode()
        await started.promise
        setEditorBuffer(kclManager, prefix + 'height = 20')
        await kclManager.safeParse(kclManager.code)
        finish.resolve(undefined)
        await oldRun

        expect(execute).not.toHaveBeenCalled()
        expect(kclManager.hasParseErrors()).toBe(false)
        expect(kclManager.hasEditsSinceLastExecutionSignal.peek()).toBe(true)
      } finally {
        await app.dispose()
      }
    }
  )

  it('flushes a pending direct editor execution before starting a sketch', async () => {
    vi.useFakeTimers()

    const { kclManager } = createKclManagerTestHarness('a')
    const executeCodeSpy = vi
      .spyOn(kclManager, 'executeCode')
      .mockResolvedValue(undefined)

    kclManager.engineCommandManager.connection = {
      disconnectAll: () => {},
      connected: true,
    } as any

    kclManager.editorView.dispatch({
      changes: { from: 1, to: 1, insert: 'b' },
    })

    await kclManager.flushPendingEditorExecution()

    expect(executeCodeSpy).toHaveBeenCalledTimes(1)
    expect(executeCodeSpy).toHaveBeenCalledWith('ab', {})

    await vi.advanceTimersByTimeAsync(1000)
    expect(executeCodeSpy).toHaveBeenCalledTimes(1)
  })

  it('waits for an active direct editor execution before starting a sketch', async () => {
    vi.useFakeTimers()

    const { kclManager } = createKclManagerTestHarness('a')
    const execution = Promise.withResolvers<undefined>()
    vi.spyOn(kclManager, 'executeCode').mockReturnValue(execution.promise)

    kclManager.engineCommandManager.connection = {
      disconnectAll: () => {},
      connected: true,
    } as any

    kclManager.editorView.dispatch({
      changes: { from: 1, to: 1, insert: 'b' },
    })

    await vi.advanceTimersByTimeAsync(1000)

    let flushCompleted = false
    const flush = kclManager.flushPendingEditorExecution().then(() => {
      flushCompleted = true
    })
    await flushPromises()
    expect(flushCompleted).toBe(false)

    execution.resolve(undefined)
    await flush
    expect(flushCompleted).toBe(true)
  })

  it('interrupts an active render and flushes only after the latest direct edit finishes', async () => {
    const run = await startInterruptibleEditorExecution()
    try {
      run.kclManager.editorView.dispatch({
        changes: { from: 4, to: 5, insert: '2' },
      })
      run.kclManager.editorView.dispatch({
        changes: { from: 4, to: 5, insert: '3' },
      })
      let flushed = false
      const flush = run.kclManager.flushPendingEditorExecution().then(() => {
        flushed = true
      })
      await flushPromises(10)
      expect(run.manager.pendingCommands).not.toHaveProperty(run.commandId)
      expect(run.execute).toHaveBeenCalledOnce()
      expect(flushed).toBe(false)

      run.unwind.resolve(undefined)
      await vi.waitFor(() => expect(run.execute).toHaveBeenCalledTimes(2))
      expect(run.parseFlags).toEqual([false])
      expect(run.maximumActive()).toBe(1)
      expect(flushed).toBe(false)
      expect(run.publishedGenerations).not.toContain(99)
      run.latest.resolve(run.finalState)
      await Promise.all([run.initialExecution, flush])
      expect(run.kclManager.code).toBe('x = 3')
      expect(run.kclManager.lastSuccessfulCode).toBe('x = 3')
      expect(run.kclManager.isExecuting).toBe(false)
      expect(flushed).toBe(true)
    } finally {
      await run.dispose()
    }
  })

  it('clears interruption before parsing a coalesced invalid edit without publishing the old result', async () => {
    const run = await startInterruptibleEditorExecution()
    try {
      run.kclManager.editorView.dispatch({
        changes: { from: 4, to: 5, insert: '2' },
      })
      run.kclManager.editorView.dispatch({
        changes: { from: 4, to: 5, insert: '' },
      })
      const flush = run.kclManager.flushPendingEditorExecution()
      await flushPromises(10)
      expect(run.manager.pendingCommands).not.toHaveProperty(run.commandId)
      run.unwind.resolve(undefined)
      await Promise.all([run.initialExecution, flush])

      expect(run.parseFlags).toEqual([false])
      expect(run.execute).toHaveBeenCalledOnce()
      expect(run.maximumActive()).toBe(1)
      expect(run.kclManager.code).toBe('x = ')
      expect(run.kclManager.hasParseErrors()).toBe(true)
      expect(run.kclManager.lastSuccessfulCode).not.toBe('x = 1')
      expect(run.publishedGenerations).not.toContain(99)
      expect(run.manager.executionIsStale).toBe(false)
      expect(run.kclManager.executeIsStale).toBeNull()
      expect(run.kclManager.isExecuting).toBe(false)
    } finally {
      await run.dispose()
    }
  })

  it('does not interrupt typing with automatic rendering disabled unless a reload is forced', async () => {
    const run = await startInterruptibleEditorExecution()
    try {
      run.kclManager.setEditorAutomaticallyRender(false)
      run.kclManager.editorView.dispatch({
        changes: { from: 4, to: 5, insert: '2' },
      })
      await flushPromises(10)
      expect(run.manager.pendingCommands).toHaveProperty(run.commandId)
      expect(run.manager.executionIsStale).toBe(false)
      expect(run.execute).toHaveBeenCalledOnce()

      run.kclManager.scheduleCurrentCodeExecution(false)
      const flush = run.kclManager.flushPendingEditorExecution()
      await flushPromises(10)
      expect(run.manager.pendingCommands).not.toHaveProperty(run.commandId)
      run.unwind.resolve(undefined)
      await vi.waitFor(() => expect(run.execute).toHaveBeenCalledTimes(2))
      expect(run.parseFlags).toEqual([false])
      expect(run.maximumActive()).toBe(1)
      run.latest.resolve(run.finalState)
      await Promise.all([run.initialExecution, flush])
      expect(run.kclManager.lastSuccessfulCode).toBe('x = 2')
    } finally {
      await run.dispose()
    }
  })

  it('tracks whether the editor differs from the last execution', () => {
    const { kclManager } = createKclManagerTestHarness('a')
    ;(kclManager as any).markCodeAsExecuted('a')

    expect(kclManager.hasEditsSinceLastExecutionSignal.value).toBe(false)

    kclManager.editorView.dispatch({
      changes: { from: 1, to: 1, insert: 'b' },
    })

    expect(kclManager.hasEditsSinceLastExecutionSignal.value).toBe(true)

    kclManager.editorView.dispatch({
      changes: { from: 1, to: 2, insert: '' },
    })

    expect(kclManager.hasEditsSinceLastExecutionSignal.value).toBe(false)
  })

  it('marks fresh direct sketch editor executions as derived source updates', async () => {
    vi.useFakeTimers()

    const { kclManager } = createKclManagerTestHarness('x = 1')
    const sceneGraphDelta = createEmptySceneGraphDelta()
    const checkpointId = 55
    const modelingSendSpy = vi.fn()
    enableSketchSolveEditorExecution(kclManager)
    kclManager.modelingSend = modelingSendSpy

    vi.spyOn(kclManager, 'executeCode').mockResolvedValue(undefined)
    vi.spyOn(kclManager.rustContext, 'hackSetProgram').mockResolvedValue({
      type: 'Success',
      sceneGraph: sceneGraphDelta.new_graph,
      execOutcome: sceneGraphDelta.exec_outcome,
      checkpointId,
    })

    kclManager.editorView.dispatch({
      changes: { from: 5, to: 5, insert: ' + 2' },
    })

    await vi.advanceTimersByTimeAsync(1000)
    await flushPromises()

    expect(modelingSendSpy).toHaveBeenCalledTimes(1)
    expect(modelingSendSpy).toHaveBeenCalledWith({
      type: 'update sketch outcome',
      data: {
        sourceDelta: { text: 'x = 1 + 2' },
        sceneGraphDelta,
        updateEditor: false,
        writeToDisk: false,
        addToHistory: false,
        checkpointId,
      },
    })
  })

  it('keeps the running sketch while a direct edit has incomplete syntax', async () => {
    vi.useFakeTimers()
    const { app, kclManager } = createKclManagerTestHarness('base')
    enableSketchSolveEditorExecution(kclManager)
    const send = vi.fn()
    kclManager.modelingSend = send
    vi.spyOn(kclManager, 'executeCode').mockResolvedValue(undefined)
    const parseErrors = vi
      .spyOn(kclManager, 'hasParseErrors')
      .mockReturnValue(true)
    const setProgram = vi.spyOn(kclManager.rustContext, 'hackSetProgram')
    kclManager.editorView.dispatch({
      changes: { from: 0, to: 4, insert: 'profile = sketch(' },
    })
    await vi.advanceTimersByTimeAsync(1_000)
    expect(setProgram).not.toHaveBeenCalled()
    expect(send).not.toHaveBeenCalled()
    parseErrors.mockRestore()
    await app.dispose()
  })

  it('reports parsed sketch names even when a deleted sketch leaves execution errors', async () => {
    vi.useFakeTimers()
    const { app, kclManager } = createKclManagerTestHarness('base')
    const source =
      '@settings(kclVersion = 3.0)\nother = sketch(on = XY) {point(at = [var 1mm, var 2mm])}\nresult = deletedSketch\n'
    const ast = await kclManager.safeParse(source)
    if (!ast) throw new Error('Expected valid syntax')
    kclManager.ast = ast
    enableSketchSolveEditorExecution(kclManager)
    const send = vi.fn()
    kclManager.modelingSend = send
    vi.spyOn(kclManager, 'executeCode').mockImplementation(async () => {
      kclManager.ast = ast
    })
    vi.spyOn(kclManager.rustContext, 'hackSetProgram').mockResolvedValue({
      type: 'ExecFailure',
      error: {},
    } as Awaited<ReturnType<typeof kclManager.rustContext.hackSetProgram>>)
    kclManager.editorView.dispatch({
      changes: { from: 0, to: 4, insert: source },
    })
    await vi.advanceTimersByTimeAsync(1_000)
    expect(send).toHaveBeenCalledExactlyOnceWith({
      type: 'sketch source changed',
      data: { sketchNames: ['other'] },
    })
    await app.dispose()
  })

  it('drops direct sketch editor executions that go stale while parsing executes', async () => {
    vi.useFakeTimers()

    const { kclManager } = createKclManagerTestHarness('x = 1')
    const deferredExecution = Promise.withResolvers<undefined>()
    const modelingSendSpy = vi.fn()
    enableSketchSolveEditorExecution(kclManager)
    kclManager.modelingSend = modelingSendSpy

    vi.spyOn(kclManager, 'executeCode').mockReturnValue(
      deferredExecution.promise
    )
    const hackSetProgramSpy = vi.spyOn(kclManager.rustContext, 'hackSetProgram')

    kclManager.editorView.dispatch({
      changes: { from: 5, to: 5, insert: ' + 2' },
    })

    await vi.advanceTimersByTimeAsync(1000)
    expect(kclManager.code).toBe('x = 1 + 2')

    kclManager.editorView.dispatch({
      changes: { from: 9, to: 9, insert: ' + 3' },
    })
    deferredExecution.resolve(undefined)
    await flushPromises()

    expect(kclManager.code).toBe('x = 1 + 2 + 3')
    expect(hackSetProgramSpy).not.toHaveBeenCalled()
    expect(modelingSendSpy).not.toHaveBeenCalled()
  })

  it('drops direct sketch editor executions that go stale while Rust updates the program', async () => {
    vi.useFakeTimers()

    const { kclManager } = createKclManagerTestHarness('x = 1')
    const sceneGraphDelta = createEmptySceneGraphDelta()
    const deferredSetProgram =
      Promise.withResolvers<
        Awaited<ReturnType<typeof kclManager.rustContext.hackSetProgram>>
      >()
    const modelingSendSpy = vi.fn()
    enableSketchSolveEditorExecution(kclManager)
    kclManager.modelingSend = modelingSendSpy

    vi.spyOn(kclManager, 'executeCode').mockResolvedValue(undefined)
    const hackSetProgramSpy = vi
      .spyOn(kclManager.rustContext, 'hackSetProgram')
      .mockReturnValue(deferredSetProgram.promise)

    kclManager.editorView.dispatch({
      changes: { from: 5, to: 5, insert: ' + 2' },
    })

    await vi.advanceTimersByTimeAsync(1000)
    await flushPromises()
    expect(hackSetProgramSpy).toHaveBeenCalledTimes(1)

    kclManager.editorView.dispatch({
      changes: { from: 9, to: 9, insert: ' + 3' },
    })
    deferredSetProgram.resolve({
      type: 'Success',
      sceneGraph: sceneGraphDelta.new_graph,
      execOutcome: sceneGraphDelta.exec_outcome,
      checkpointId: 55,
    })
    await flushPromises()

    expect(kclManager.code).toBe('x = 1 + 2 + 3')
    expect(modelingSendSpy).not.toHaveBeenCalled()
  })

  it('debounces repeated programmatic updates so only the latest buffer is written', async () => {
    vi.useFakeTimers()

    const { kclManager } = createKclManagerTestHarness('start')
    const writeSpy = vi.spyOn(kclManager, 'write').mockResolvedValue(undefined)

    kclManager.path = '/tmp/kcl-manager-write-test.kcl'
    ;(kclManager as any).markFileCodeAsSynced('start')
    kclManager.engineCommandManager.started = true
    vi.spyOn(kclManager.textFileIO, 'read').mockResolvedValue('start')

    kclManager.updateCodeEditor('first', {
      shouldExecute: false,
      shouldWriteToDisk: true,
      shouldResetCamera: false,
    })

    await vi.advanceTimersByTimeAsync(500)

    kclManager.updateCodeEditor('second', {
      shouldExecute: false,
      shouldWriteToDisk: true,
      shouldResetCamera: false,
    })

    await vi.advanceTimersByTimeAsync(1_499)
    expect(writeSpy).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(1)
    expect(writeSpy).toHaveBeenCalledTimes(1)
    expect(writeSpy).toHaveBeenCalledWith('second')
  })

  it('flushes the latest buffer immediately and cancels stale queued writes', async () => {
    vi.useFakeTimers()

    const { kclManager } = createKclManagerTestHarness('start')
    const writeSpy = vi.spyOn(kclManager, 'write').mockResolvedValue(undefined)

    kclManager.path = '/tmp/kcl-manager-flush-test.kcl'
    ;(kclManager as any).markFileCodeAsSynced('start')
    kclManager.engineCommandManager.started = true
    vi.spyOn(kclManager.textFileIO, 'read').mockResolvedValue('start')

    kclManager.updateCodeEditor('sketch only', {
      shouldExecute: false,
      shouldWriteToDisk: true,
      shouldResetCamera: false,
    })

    await vi.advanceTimersByTimeAsync(500)

    kclManager.updateCodeEditor('full generated extrusion', {
      shouldExecute: false,
      shouldWriteToDisk: true,
      shouldResetCamera: false,
    })

    await kclManager.flushWriteToFile({
      suppressConflictToast: true,
    })

    expect(writeSpy).toHaveBeenCalledTimes(1)
    expect(writeSpy).toHaveBeenCalledWith('full generated extrusion')

    await vi.advanceTimersByTimeAsync(1_500)
    expect(writeSpy).toHaveBeenCalledTimes(1)
  })

  it('does not let a delayed save write into a file selected later', async () => {
    vi.useFakeTimers()

    const sourcePath = '/tmp/source.kcl'
    const destinationPath = '/tmp/destination.kcl'
    const sourceCode = 'source contents'
    const destinationCode = 'destination contents'
    const { kclManager } = createKclManagerTestHarness(sourceCode)
    const writeSpy = vi.spyOn(kclManager.textFileIO, 'write')

    kclManager.path = sourcePath
    ;(kclManager as any).markFileCodeAsSynced(sourceCode)
    vi.spyOn(kclManager.textFileIO, 'read').mockResolvedValue(destinationCode)

    const pendingWrite = kclManager.writeToFile('pending source edit')
    kclManager.path = destinationPath
    ;(kclManager as any).markFileCodeAsSynced(destinationCode)

    await vi.advanceTimersByTimeAsync(1_500)
    await pendingWrite

    expect(writeSpy).not.toHaveBeenCalled()
  })

  it('flushes the source editor before switching to another file', async () => {
    const sourcePath = '/tmp/source.kcl'
    const destinationPath = '/tmp/destination.kcl'
    const sourceCode = 'source contents'
    const editedSourceCode = 'edited source contents'
    const destinationCode = 'destination contents'
    const files = new Map([
      [sourcePath, sourceCode],
      [destinationPath, destinationCode],
    ])
    const { kclManager } = createKclManagerTestHarness(sourceCode)

    kclManager.path = sourcePath
    ;(kclManager as any).markFileCodeAsSynced(sourceCode)
    vi.spyOn(kclManager.textFileIO, 'read').mockImplementation(async (path) => {
      const contents = files.get(path)
      if (contents === undefined) {
        throw new Error(`Unexpected path: ${path}`)
      }
      return contents
    })
    const writeSpy = vi
      .spyOn(kclManager.textFileIO, 'write')
      .mockImplementation(async (path, contents) => {
        files.set(path, contents)
      })

    kclManager.updateCodeEditor(editedSourceCode, {
      shouldExecute: false,
      shouldWriteToDisk: true,
      shouldResetCamera: false,
    })

    await KclManager.fromFile(
      new File(destinationPath, kclManager.textFileIO),
      (kclManager as any).systemDeps,
      kclManager,
      destinationCode
    )

    expect(writeSpy).toHaveBeenCalledWith(sourcePath, editedSourceCode)
    expect(files.get(sourcePath)).toBe(editedSourceCode)
    expect(files.get(destinationPath)).toBe(destinationCode)
    expect(kclManager.path).toBe(destinationPath)
    expect(kclManager.code).toBe(destinationCode)
  })

  it('drops an outgoing file execution scheduled before the user switches buffers', async () => {
    vi.useFakeTimers()
    const { kclManager } = createKclManagerTestHarness('source')
    kclManager.path = '/project/a.kcl'
    ;(kclManager as any).markFileCodeAsSynced('source')
    const execute = vi
      .spyOn(kclManager, 'executeCode')
      .mockResolvedValue(undefined)
    kclManager.scheduleCurrentCodeExecution(true)
    await switchFileInBackground(kclManager, '/project/b.kcl', 'target')
    await vi.advanceTimersByTimeAsync(1_000)
    expect(kclManager.code).toBe('target')
    expect(execute).not.toHaveBeenCalled()
  })

  it('displays the target buffer while an outgoing save is waiting for acknowledgement', async () => {
    const { kclManager } = createKclManagerTestHarness('original')
    kclManager.path = '/project/a.kcl'
    ;(kclManager as any).markFileCodeAsSynced('original')
    const gate = Promise.withResolvers<undefined>()
    const read = vi
      .spyOn(kclManager.textFileIO, 'read')
      .mockImplementation(async (path) =>
        path.endsWith('a.kcl') ? 'original' : 'target'
      )
    const write = vi
      .spyOn(kclManager.textFileIO, 'write')
      .mockImplementation(async () => gate.promise)
    setEditorBuffer(kclManager, 'edited source')
    await switchFileInBackground(kclManager, '/project/b.kcl', undefined)
    expect(kclManager.path).toBe('/project/b.kcl')
    expect(kclManager.code).toBe('target')
    await vi.waitFor(() =>
      expect(write).toHaveBeenCalledWith('/project/a.kcl', 'edited source')
    )
    await switchFileInBackground(kclManager, '/project/a.kcl', undefined)
    expect(kclManager.code).toBe('edited source')
    gate.resolve(undefined)
    await vi.waitFor(() =>
      expect(kclManager.getPendingFileCode('/project/a.kcl')).toBeUndefined()
    )
    expect(kclManager.code).toBe('edited source')
    expect(write).toHaveBeenCalledTimes(1)
    read.mockRestore()
    write.mockRestore()
  })

  it('preserves newer outgoing edits while an earlier save is in flight', async () => {
    const { kclManager } = createKclManagerTestHarness('original')
    kclManager.path = '/project/a.kcl'
    ;(kclManager as any).markFileCodeAsSynced('original')
    const files = new Map([
      ['/project/a.kcl', 'original'],
      ['/project/b.kcl', 'target'],
    ])
    const gate = Promise.withResolvers<undefined>()
    const read = vi
      .spyOn(kclManager.textFileIO, 'read')
      .mockImplementation(async (path) => files.get(path) ?? '')
    const write = vi
      .spyOn(kclManager.textFileIO, 'write')
      .mockImplementation(async (path, code) => {
        files.set(path, code)
        await gate.promise
      })
    setEditorBuffer(kclManager, 'first edit')
    const saving = kclManager.flushWriteToFile()
    await vi.waitFor(() => expect(write).toHaveBeenCalledOnce())
    setEditorBuffer(kclManager, 'latest edit')
    await switchFileInBackground(kclManager, '/project/b.kcl', undefined)
    expect(kclManager.code).toBe('target')
    gate.resolve(undefined)
    await saving
    await vi.waitFor(() =>
      expect(files.get('/project/a.kcl')).toBe('latest edit')
    )
    expect(files.get('/project/b.kcl')).toBe('target')
    read.mockRestore()
    write.mockRestore()
  })

  it('recognizes its outgoing save when the file is selected and edited again', async () => {
    const { kclManager } = createKclManagerTestHarness('original')
    kclManager.path = '/project/a.kcl'
    ;(kclManager as any).markFileCodeAsSynced('original')
    let stored = 'original'
    const gate = Promise.withResolvers<undefined>()
    const read = vi
      .spyOn(kclManager.textFileIO, 'read')
      .mockImplementation(async (path) =>
        path.endsWith('a.kcl') ? stored : 'target'
      )
    const write = vi
      .spyOn(kclManager.textFileIO, 'write')
      .mockImplementation(async (_path, code) => {
        stored = code
        await gate.promise
      })
    setEditorBuffer(kclManager, 'outgoing edit')
    await switchFileInBackground(kclManager, '/project/b.kcl', undefined)
    await vi.waitFor(() => expect(write).toHaveBeenCalledOnce())
    await switchFileInBackground(kclManager, '/project/a.kcl', undefined)
    setEditorBuffer(kclManager, 'newer edit')
    kclManager.onWatchEvent.at(-1)?.('change', '/project/a.kcl')
    await flushPromises()
    expect(kclManager.code).toBe('newer edit')
    expect(toastMocks.error).not.toHaveBeenCalled()
    gate.resolve(undefined)
    await kclManager.waitForFileSaves()
    read.mockRestore()
    write.mockRestore()
  })

  it('serializes navigation behind a slow pre-write read without blocking the target editor', async () => {
    vi.useFakeTimers()
    const { app, kclManager } = createKclManagerTestHarness('original')
    kclManager.path = '/project/a.kcl'
    kclManager.synchronizeCurrentEditorAfterDirectGlobalReplay({
      filePath: kclManager.path,
      nextContent: 'original',
      shouldSyncRust: false,
    })
    const gate = Promise.withResolvers<string>()
    const read = vi
      .spyOn(kclManager.textFileIO, 'read')
      .mockReturnValueOnce(gate.promise)
      .mockResolvedValue('original')
    const write = vi
      .spyOn(kclManager.textFileIO, 'write')
      .mockResolvedValue(undefined)
    try {
      // Start a real save and leave its read pending before any bytes are written.
      setEditorBuffer(kclManager, 'outgoing edit')
      const changed = kclManager.flushWriteToFile()
      await vi.advanceTimersByTimeAsync(0)
      expect(read).toHaveBeenCalledOnce()
      await switchFileInBackground(kclManager, '/project/b.kcl', 'target')
      await vi.advanceTimersByTimeAsync(7_000)
      expect(kclManager.code).toBe('target')
      expect(read).toHaveBeenCalledOnce()
      expect(write).not.toHaveBeenCalled()
      gate.resolve('original')
      await Promise.all([changed, kclManager.waitForFileSaves()])
      expect(write.mock.calls).toEqual([['/project/a.kcl', 'outgoing edit']])
      expect(kclManager.code).toBe('target')
    } finally {
      gate.resolve('original')
      await kclManager.waitForFileSaves()
      await app.dispose()
      vi.useRealTimers()
    }
  })

  it.each(['success', 'failure'])(
    'invalidates a queued outgoing save when a cloud snapshot supersedes it (%s)',
    async (outcome) => {
      const { app, kclManager } = createKclManagerTestHarness('original')
      kclManager.path = '/project/a.kcl'
      kclManager.synchronizeCurrentEditorAfterDirectGlobalReplay({
        filePath: kclManager.path,
        nextContent: 'original',
        shouldSyncRust: false,
      })
      const gate = Promise.withResolvers<undefined>()
      vi.spyOn(kclManager.textFileIO, 'read').mockResolvedValue('original')
      const write = vi
        .spyOn(kclManager.textFileIO, 'write')
        .mockImplementation(async () => {
          await gate.promise
          kclManager.adoptStorageSnapshot('/project', 'target')
          if (outcome === 'failure')
            throw new Error('Superseded acknowledgement failed')
        })
      setEditorBuffer(kclManager, 'first edit')
      const saving = kclManager.flushWriteToFile()
      try {
        await vi.waitFor(() => expect(write).toHaveBeenCalledOnce())
        setEditorBuffer(kclManager, 'superseded outgoing edit')
        await switchFileInBackground(kclManager, '/project/b.kcl', 'target')
        gate.resolve(undefined)
        await saving
        await kclManager.waitForFileSaves()
        expect(write).toHaveBeenCalledOnce()
        expect(kclManager.code).toBe('target')
        expect(kclManager.getPendingFileCode('/project/a.kcl')).toBeUndefined()
        expect(kclManager.saveState.value).toBe('saved')
      } finally {
        gate.resolve(undefined)
        await kclManager.waitForFileSaves()
        await app.dispose()
      }
    }
  )

  it('flushes a clean reopened file without waiting for its outgoing acknowledgement', async () => {
    vi.useFakeTimers()
    const { app, kclManager } = createKclManagerTestHarness('original')
    kclManager.path = '/project/a.kcl'
    kclManager.systemDeps.projectPath.value = '/project'
    kclManager.synchronizeCurrentEditorAfterDirectGlobalReplay({
      filePath: kclManager.path,
      nextContent: 'original',
      shouldSyncRust: false,
    })
    let stored = 'original'
    const gate = Promise.withResolvers<undefined>()
    vi.spyOn(kclManager.textFileIO, 'read').mockImplementation(
      async () => stored
    )
    const write = vi
      .spyOn(kclManager.textFileIO, 'write')
      .mockImplementation(async (_path, code) => {
        stored = code
        await gate.promise
      })
    setEditorBuffer(kclManager, 'outgoing edit')
    try {
      await switchFileInBackground(kclManager, '/project/b.kcl', 'target')
      await vi.advanceTimersByTimeAsync(0)
      expect(write).toHaveBeenCalledOnce()
      await switchFileInBackground(kclManager, '/project/a.kcl', undefined)
      // The watcher can observe the bytes before the write acknowledgement arrives.
      kclManager.onWatchEvent.at(-1)?.('change', kclManager.path)
      await vi.advanceTimersByTimeAsync(0)
      expect(kclManager.hasUnsavedLocalChanges()).toBe(false)
      let flushed = false
      const flushing = kclManager.flushWriteToFile().then((result) => {
        flushed = result
      })
      await vi.advanceTimersByTimeAsync(7_000)
      expect(flushed).toBe(true)
      expect(write).toHaveBeenCalledOnce()
      gate.resolve(undefined)
      await Promise.all([flushing, kclManager.waitForFileSaves()])
    } finally {
      gate.resolve(undefined)
      await kclManager.waitForFileSaves()
      await app.dispose()
      vi.useRealTimers()
    }
  })

  it('does not accept an old acknowledgement after a newer save changed the baseline', async () => {
    vi.useFakeTimers()
    const { app, kclManager } = createKclManagerTestHarness('original')
    kclManager.path = '/project/a.kcl'
    kclManager.synchronizeCurrentEditorAfterDirectGlobalReplay({
      filePath: kclManager.path,
      nextContent: 'original',
      shouldSyncRust: false,
    })
    let stored = 'original'
    const gate = Promise.withResolvers<undefined>()
    vi.spyOn(kclManager.textFileIO, 'read').mockImplementation(
      async () => stored
    )
    const write = vi
      .spyOn(kclManager.textFileIO, 'write')
      .mockImplementation(async (_path, code) => {
        if (code === 'first') await gate.promise
        stored = code
      })
    try {
      setEditorBuffer(kclManager, 'first')
      const first = kclManager.writeToFile()
      await vi.advanceTimersByTimeAsync(EDITOR_SAVE_DEBOUNCE_MS)
      setEditorBuffer(kclManager, 'second')
      const second = kclManager.writeToFile()
      await vi.advanceTimersByTimeAsync(EDITOR_SAVE_DEBOUNCE_MS)
      commitEditorBuffer(kclManager, 'latest')
      gate.resolve(undefined)
      await vi.advanceTimersByTimeAsync(0)
      await Promise.all([first, second])
      expect(stored).toBe('second')
      // Another client restores earlier contents while the newest edit is still debouncing.
      stored = 'first'
      await vi.advanceTimersByTimeAsync(EDITOR_SAVE_DEBOUNCE_MS)
      expect(write.mock.calls.map(([, code]) => code)).toEqual([
        'first',
        'second',
      ])
      expect(stored).toBe('first')
      expect(kclManager.code).toBe('latest')
      expect(kclManager.hasUnsavedLocalChanges()).toBe(true)
    } finally {
      gate.resolve(undefined)
      await kclManager.waitForFileSaves()
      await app.dispose()
      vi.useRealTimers()
    }
  })

  it('reopens a clean saved buffer when its disk read overlaps the outgoing acknowledgement', async () => {
    const { app, kclManager } = createKclManagerTestHarness('original')
    kclManager.path = '/project/a.kcl'
    kclManager.synchronizeCurrentEditorAfterDirectGlobalReplay({
      filePath: kclManager.path,
      nextContent: 'original',
      shouldSyncRust: false,
    })
    const acknowledgement = Promise.withResolvers<undefined>()
    const readGate = Promise.withResolvers<string>()
    const read = vi
      .spyOn(kclManager.textFileIO, 'read')
      .mockResolvedValueOnce('original')
      .mockReturnValue(readGate.promise)
    const write = vi
      .spyOn(kclManager.textFileIO, 'write')
      .mockReturnValue(acknowledgement.promise)
    setEditorBuffer(kclManager, 'saved edit')
    try {
      await switchFileInBackground(kclManager, '/project/b.kcl', 'target')
      await vi.waitFor(() => expect(write).toHaveBeenCalledOnce())
      const reopening = switchFileInBackground(
        kclManager,
        '/project/a.kcl',
        undefined
      )
      await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(2))
      acknowledgement.resolve(undefined)
      await kclManager.waitForFileSaves()
      readGate.resolve('original')
      await reopening
      expect(kclManager.code).toBe('saved edit')
      expect(kclManager.hasUnsavedLocalChanges()).toBe(false)
      expect(kclManager.getPendingFileCode('/project/a.kcl')).toBeUndefined()
    } finally {
      acknowledgement.resolve(undefined)
      readGate.resolve('original')
      await kclManager.waitForFileSaves()
      await app.dispose()
    }
  })

  it('finishes a captured outgoing save after closing without changing the target buffer or rearming its watcher', async () => {
    const { app, kclManager } = createKclManagerTestHarness('original')
    kclManager.path = '/project/a.kcl'
    kclManager.synchronizeCurrentEditorAfterDirectGlobalReplay({
      filePath: kclManager.path,
      nextContent: 'original',
      shouldSyncRust: false,
    })
    const gate = Promise.withResolvers<string>()
    vi.spyOn(kclManager.textFileIO, 'read').mockReturnValue(gate.promise)
    const write = vi
      .spyOn(kclManager.textFileIO, 'write')
      .mockResolvedValue(undefined)
    setEditorBuffer(kclManager, 'outgoing edit')
    try {
      await switchFileInBackground(kclManager, '/project/b.kcl', 'target')
      kclManager.close()
      const watch = vi.spyOn(kclManager, 'watch')
      gate.resolve('original')
      await kclManager.waitForFileSaves()
      expect(write.mock.calls).toEqual([['/project/a.kcl', 'outgoing edit']])
      expect(kclManager.code).toBe('target')
      expect(watch).not.toHaveBeenCalled()
      expect(kclManager.watching).toBe(false)
    } finally {
      gate.resolve('original')
      await kclManager.waitForFileSaves()
      await app.dispose()
    }
  })

  it('retains outgoing edits in memory if their background save fails', async () => {
    const { kclManager } = createKclManagerTestHarness('original')
    kclManager.path = '/project/a.kcl'
    ;(kclManager as any).markFileCodeAsSynced('original')
    const read = vi
      .spyOn(kclManager.textFileIO, 'read')
      .mockResolvedValue('original')
    const write = vi
      .spyOn(kclManager.textFileIO, 'write')
      .mockRejectedValue(new Error('Offline'))
    setEditorBuffer(kclManager, 'unsaved source')
    await switchFileInBackground(kclManager, '/project/b.kcl', 'target')
    await vi.waitFor(() =>
      expect(toastMocks.error).toHaveBeenCalledWith(
        'Could not save the outgoing file. Its edits remain in memory.'
      )
    )
    await switchFileInBackground(kclManager, '/project/a.kcl', undefined)
    expect(kclManager.code).toBe('unsaved source')
    read.mockRestore()
    write.mockRestore()
  })

  it.each([false, true])(
    'reloads clean editor state and defers execution to snapshot storage refresh (snapshot storage: %s)',
    async (snapshotStorage) => {
      const { app, kclManager } = createKclManagerTestHarness('from disk')
      const update = vi.spyOn(kclManager, 'updateCodeEditor')

      kclManager.path = '/tmp/kcl-manager-watch-test.kcl'
      kclManager.systemDeps.project = signal(
        createProjectForTest('/tmp/project')
      )
      kclManager.systemDeps.projectPath.value = '/tmp/project'
      const storage = app.projectSession.storageFor('/tmp/project')
      kclManager.systemDeps.projectSession = {
        editorChanged: app.projectSession.editorChanged,
        writeThumbnail: app.projectSession.writeThumbnail,
        storageFor: () => ({
          ...storage,
          externalChanges: snapshotStorage ? 'snapshot' : 'files',
        }),
      }
      ;(kclManager as any).markFileCodeAsSynced('from disk')

      vi.spyOn(kclManager.textFileIO, 'read').mockResolvedValue('external edit')

      const watchHandler = kclManager.onWatchEvent.at(-1)
      expect(watchHandler).toBeDefined()

      watchHandler?.('change', kclManager.path)
      await flushPromises()

      expect(kclManager.code).toBe('external edit')
      expect(update).toHaveBeenCalledWith(
        'external edit',
        expect.objectContaining({
          shouldExecute: !snapshotStorage,
          shouldWriteToDisk: false,
        })
      )
    }
  )

  it('blocks edits when storage denies writes while allowing authoritative contents to load', () => {
    const { app, kclManager } = createKclManagerTestHarness('original')
    const storage = app.projectSession.storageFor('/project')
    kclManager.systemDeps.projectSession = {
      editorChanged: app.projectSession.editorChanged,
      writeThumbnail: app.projectSession.writeThumbnail,
      storageFor: () => ({
        ...storage,
        writeAvailability: signal({ writable: false, reason: 'Read only' }),
      }),
    }
    kclManager.updateCodeEditor('blocked', {
      shouldExecute: false,
      shouldWriteToDisk: true,
    })
    expect(kclManager.code).toBe('original')
    kclManager.updateCodeEditor('authoritative', {
      shouldExecute: false,
      shouldWriteToDisk: false,
    })
    expect(kclManager.code).toBe('authoritative')
  })

  it.each(['sketchSolveMode', 'idle'])(
    'refreshes a project edit in %s',
    (mode) => {
      const { kclManager } = createKclManagerTestHarness('original')
      kclManager.modelingState = {
        matches: (value: unknown) => value === mode,
      } as unknown as NonNullable<KclManager['modelingState']>
      const send = vi
        .spyOn(kclManager.engineCommandManager, 'modelingSend')
        .mockImplementation(() => {})
      const execute = vi
        .spyOn(kclManager, 'scheduleCurrentCodeExecution')
        .mockImplementation(() => {})
      const update = vi
        .spyOn(kclManager, 'updateCodeEditor')
        .mockImplementation(() => {})
      kclManager.applyProjectCode('edit', 'grouped')
      expect(update).toHaveBeenCalledWith(
        'edit',
        expect.objectContaining({
          shouldWriteToDisk: false,
          shouldExecute: false,
          shouldClearHistory: false,
        })
      )
      const result = kclManager.refreshAfterEdit()
      if (mode === 'sketchSolveMode') {
        expect(result).toBe('exited-sketch')
        expect(send).toHaveBeenCalledWith({ type: 'Exit sketch' })
        expect(execute).not.toHaveBeenCalled()
      } else {
        expect(result).toBe('scheduled')
        expect(execute).toHaveBeenCalledWith(true, { updateThumbnail: true })
      }
    }
  )

  it('resumes file reloads only after every writer and history group releases its hold', async () => {
    const { kclManager } = createKclManagerTestHarness('original')
    const first = kclManager.deferFileReload('project-write')
    const second = kclManager.deferFileReload('project-write')
    const history = kclManager.deferFileReload('history')
    first()
    first()
    expect(kclManager.projectWriteInProgress).toBe(true)
    second()
    expect(kclManager.projectWriteInProgress).toBe(false)
    kclManager.path = '/tmp/main.kcl'
    const internals = kclManager as unknown as {
      markFileCodeAsSynced(code: string): void
      systemDeps: { projectPath: { value: string } }
    }
    internals.systemDeps.projectPath.value = '/tmp'
    internals.markFileCodeAsSynced('original')
    vi.spyOn(kclManager.textFileIO, 'read').mockResolvedValue('updated')
    const watch = kclManager.onWatchEvent.at(-1)
    watch?.('change', kclManager.path)
    await flushPromises()
    expect(kclManager.code).toBe('original')
    history()
    watch?.('change', kclManager.path)
    await flushPromises()
    expect(kclManager.code).toBe('updated')
  })

  it('does not reload Zookeeper disk watcher updates into the active editor', async () => {
    const { kclManager } = createKclManagerTestHarness('from disk')
    const updateCodeEditorSpy = vi.spyOn(kclManager, 'updateCodeEditor')

    kclManager.path = '/tmp/kcl-manager-zookeeper-watch-test.kcl'
    kclManager.deferFileReload('project-write')
    ;(kclManager as any).systemDeps.projectPath.value = '/tmp/project'
    ;(kclManager as any).markFileCodeAsSynced('from disk')

    vi.spyOn(kclManager.textFileIO, 'read').mockResolvedValue('zookeeper edit')

    const watchHandler = kclManager.onWatchEvent.at(-1)
    expect(watchHandler).toBeDefined()

    watchHandler?.('change', kclManager.path)
    await flushPromises()

    expect(updateCodeEditorSpy).not.toHaveBeenCalled()
    expect(kclManager.code).toBe('from disk')
  })

  it('does not report Zookeeper disk writes as conflicts when the editor snapshot is stale', async () => {
    const { kclManager } = createKclManagerTestHarness('zookeeper edit')
    const updateCodeEditorSpy = vi.spyOn(kclManager, 'updateCodeEditor')
    const testInternals = kclManager as unknown as {
      markFileCodeAsSynced(code: string): void
      systemDeps: { projectPath: { value: string } }
    }

    kclManager.path = '/tmp/kcl-manager-zookeeper-watch-test.kcl'
    kclManager.deferFileReload('project-write')
    testInternals.systemDeps.projectPath.value = '/tmp/project'
    testInternals.markFileCodeAsSynced('from disk')

    vi.spyOn(kclManager.textFileIO, 'read').mockResolvedValue(
      'newer zookeeper edit'
    )

    const watchHandler = kclManager.onWatchEvent.at(-1)
    expect(watchHandler).toBeDefined()

    watchHandler?.('change', kclManager.path)
    await flushPromises()

    expect(toastMocks.error).not.toHaveBeenCalled()
    expect(updateCodeEditorSpy).not.toHaveBeenCalled()
    expect(kclManager.code).toBe('zookeeper edit')
  })

  it('reports external disk conflicts when the editor has unsaved changes', async () => {
    const { kclManager } = createKclManagerTestHarness('local edit')
    const updateCodeEditorSpy = vi.spyOn(kclManager, 'updateCodeEditor')
    const testInternals = kclManager as unknown as {
      markFileCodeAsSynced(code: string): void
      systemDeps: { projectPath: { value: string } }
    }

    kclManager.path = '/tmp/kcl-manager-external-watch-test.kcl'
    testInternals.systemDeps.projectPath.value = '/tmp/project'
    testInternals.markFileCodeAsSynced('from disk')

    vi.spyOn(kclManager.textFileIO, 'read').mockResolvedValue('external edit')

    const watchHandler = kclManager.onWatchEvent.at(-1)
    expect(watchHandler).toBeDefined()

    watchHandler?.('change', kclManager.path)
    await flushPromises()

    expect(toastMocks.error).toHaveBeenCalledWith(
      'File changed on disk while this editor has unsaved changes. Reload was skipped to protect your work.'
    )
    expect(updateCodeEditorSpy).not.toHaveBeenCalled()
    expect(kclManager.code).toBe('local edit')
  })

  it.each([false, true])(
    'ignores an acknowledged snapshot while newer geometry is in memory (cloud: %s)',
    async (cloud) => {
      vi.useFakeTimers()
      const { app, kclManager } = createKclManagerTestHarness('saved geometry')
      kclManager.path = '/project/main.kcl'
      kclManager.synchronizeCurrentEditorAfterDirectGlobalReplay({
        filePath: kclManager.path,
        nextContent: 'saved geometry',
        shouldSyncRust: false,
      })
      kclManager.systemDeps.projectPath.value = '/project'
      kclManager.systemDeps.project = signal(
        createProjectForTest('/project', {
          cloudProjectId: cloud ? 'remote' : undefined,
        })
      )
      setEditorBuffer(kclManager, 'newer geometry preview')
      const read = Promise.withResolvers<string>()
      vi.spyOn(kclManager.textFileIO, 'read').mockReturnValue(read.promise)
      kclManager.onWatchEvent.at(-1)?.('change', kclManager.path)
      await vi.advanceTimersByTimeAsync(7_000)
      read.resolve('saved geometry')
      await vi.advanceTimersByTimeAsync(0)
      expect(kclManager.code).toBe('newer geometry preview')
      expect(kclManager.hasUnsavedLocalChanges()).toBe(true)
      expect(toastMocks.error).not.toHaveBeenCalled()
      await app.dispose()
    }
  )

  it('does not reload active editor disk updates while Zookeeper history is pending', async () => {
    const { kclManager } = createKclManagerTestHarness('zookeeper edit')
    const updateCodeEditorSpy = vi.spyOn(kclManager, 'updateCodeEditor')
    const testInternals = kclManager as unknown as {
      markFileCodeAsSynced(code: string): void
      systemDeps: { projectPath: { value: string } }
    }

    kclManager.path = '/tmp/kcl-manager-zookeeper-history-pending-test.kcl'
    kclManager.deferFileReload('history')
    testInternals.systemDeps.projectPath.value = '/tmp/project'
    testInternals.markFileCodeAsSynced('from disk')

    vi.spyOn(kclManager.textFileIO, 'read').mockResolvedValue(
      'newer zookeeper edit'
    )

    const watchHandler = kclManager.onWatchEvent.at(-1)
    expect(watchHandler).toBeDefined()

    watchHandler?.('change', kclManager.path)
    await flushPromises()

    expect(toastMocks.error).not.toHaveBeenCalled()
    expect(updateCodeEditorSpy).not.toHaveBeenCalled()
    expect(kclManager.code).toBe('zookeeper edit')
  })

  it('arms disk watcher when reusing the singleton editor for an opened file', async () => {
    const { kclManager } = createKclManagerTestHarness('')
    const path = '/tmp/kcl-manager-watch-open-test.kcl'
    const readSpy = vi
      .spyOn(kclManager.textFileIO, 'read')
      .mockResolvedValue('opened code')
    const watchSpy = vi
      .spyOn(kclManager.textFileIO, 'watch')
      .mockImplementation(() => {})

    const opened = await KclManager.fromFile(
      new File(path, kclManager.textFileIO, 101),
      (kclManager as any).systemDeps,
      kclManager
    )

    expect(opened).toBe(kclManager)
    expect(kclManager.watching).toBe(true)
    expect(watchSpy).toHaveBeenCalledWith(
      path,
      expect.any(String),
      expect.any(Function)
    )

    readSpy.mockRestore()
    watchSpy.mockRestore()
  })

  it('seeds the default KCL version when the user clears main.kcl', async () => {
    const { kclManager } = createKclManagerTestHarness('x = 1')
    await kclManager.wasmInstancePromise
    vi.useFakeTimers()

    const writeSpy = vi.spyOn(kclManager, 'write').mockResolvedValue(undefined)
    vi.spyOn(kclManager, 'executeCode').mockResolvedValue(undefined)

    kclManager.path = '/tmp/project/main.kcl'
    ;(kclManager as any).markFileCodeAsSynced('x = 1')
    kclManager.engineCommandManager.started = true
    vi.spyOn(kclManager.textFileIO, 'read').mockResolvedValue('x = 1')

    kclManager.editorView.dispatch({
      changes: {
        from: 0,
        to: kclManager.editorView.state.doc.length,
        insert: '',
      },
    })

    expect(kclManager.code).toBe('')

    await vi.advanceTimersByTimeAsync(1_500)

    const defaultVersionLiteral = DEFAULT_KCL_VERSION.includes('preview')
      ? JSON.stringify(DEFAULT_KCL_VERSION)
      : DEFAULT_KCL_VERSION
    const expectedCode = `@settings(kclVersion = ${defaultVersionLiteral})\n`

    expect(kclManager.code).toBe(expectedCode)
    expect(writeSpy).toHaveBeenCalledExactlyOnceWith(expectedCode)

    await vi.advanceTimersByTimeAsync(1_500)

    expect(writeSpy).toHaveBeenCalledTimes(1)
    expect(writeSpy).toHaveBeenCalledWith(expectedCode)
  })

  it('refreshes derived state when restoring cached editor state for a reopened file', async () => {
    vi.useFakeTimers()

    const mainPath = '/tmp/kcl-manager-restored-main.kcl'
    const depsPath = '/tmp/kcl-manager-restored-deps.kcl'
    const mainCode = 'import x from "deps.kcl"\n'
    const depsCode = 'export x = 42\n'
    const { kclManager } = createKclManagerTestHarness(mainCode)
    const systemDeps = (kclManager as any).systemDeps

    kclManager.path = mainPath
    kclManager.id = 1

    vi.spyOn(kclManager.textFileIO, 'read').mockImplementation(async (path) => {
      return path === depsPath ? depsCode : mainCode
    })

    await KclManager.fromFile(
      new File(depsPath, kclManager.textFileIO, 2),
      systemDeps,
      kclManager
    )

    const sendUpdateFileSpy = vi
      .spyOn(kclManager.rustContext, 'sendUpdateFile')
      .mockResolvedValue(undefined)
    const executeCodeSpy = vi
      .spyOn(kclManager, 'executeCode')
      .mockResolvedValue(undefined)
    kclManager.engineCommandManager.connection = {
      disconnectAll: () => {},
      connected: true,
    } as typeof kclManager.engineCommandManager.connection

    await KclManager.fromFile(
      new File(mainPath, kclManager.textFileIO, 1),
      systemDeps,
      kclManager
    )

    expect(sendUpdateFileSpy).toHaveBeenCalledWith(1, mainCode)

    await vi.advanceTimersByTimeAsync(1000)

    expect(executeCodeSpy).toHaveBeenCalledWith(mainCode, {
      frameScene: expect.any(Function),
    })
  })

  it('does not overwrite dirty editor state when an external reload resolves later', async () => {
    const { kclManager } = createKclManagerTestHarness('local base')
    const deferredRead = Promise.withResolvers<string>()
    const updateCodeEditorSpy = vi.spyOn(kclManager, 'updateCodeEditor')

    kclManager.path = '/tmp/kcl-manager-watch-test.kcl'
    ;(kclManager as any).systemDeps.projectPath.value = '/tmp/project'
    ;(kclManager as any).markFileCodeAsSynced('local base')

    vi.spyOn(kclManager.textFileIO, 'read').mockReturnValue(
      deferredRead.promise
    )

    const watchHandler = kclManager.onWatchEvent.at(-1)
    expect(watchHandler).toBeDefined()

    watchHandler?.('change', kclManager.path)

    kclManager.updateCodeEditor('local newer', {
      shouldExecute: false,
      shouldWriteToDisk: false,
      shouldResetCamera: false,
    })

    expect(updateCodeEditorSpy).toHaveBeenCalledTimes(1)

    deferredRead.resolve('external edit')
    await flushPromises()

    expect(kclManager.code).toBe('local newer')
    expect(updateCodeEditorSpy).toHaveBeenCalledTimes(1)
  })

  it('refuses to replace the editor with an empty AST unless deletion was explicit', async () => {
    const { kclManager } = createKclManagerTestHarness('preserve me')
    const writeToFileSpy = vi
      .spyOn(kclManager, 'writeToFile')
      .mockResolvedValue(undefined)

    await kclManager.updateEditorWithAstAndWriteToFile(createEmptyAst())

    expect(kclManager.code).toBe('preserve me')
    expect(writeToFileSpy).not.toHaveBeenCalled()
  })

  it('drops stale sketch checkpoint restores when a newer local edit lands first', async () => {
    const { kclManager } = createKclManagerTestHarness('checkpoint base')
    const deferredRestore = Promise.withResolvers<{
      kclSource: SourceDelta
      sceneGraphDelta: SceneGraphDelta
    }>()
    const modelingSendSpy = vi.fn((event: unknown) => {
      if (
        typeof event === 'object' &&
        event !== null &&
        'type' in event &&
        event.type === 'update sketch outcome' &&
        'data' in event
      ) {
        const data = event.data as {
          sourceDelta: SourceDelta
        }
        kclManager.updateCodeEditor(data.sourceDelta.text, {
          shouldExecute: false,
          shouldWriteToDisk: false,
          shouldResetCamera: false,
          shouldAddToHistory: false,
        })
      }
    })

    kclManager.modelingState = {
      matches: (value: unknown) => value === 'sketchSolveMode',
    } as any
    kclManager.modelingSend = modelingSendSpy

    vi.spyOn(kclManager.rustContext, 'restoreSketchCheckpoint').mockReturnValue(
      deferredRestore.promise
    )

    void (kclManager as any).restoreSketchCheckpointForHistory(42)

    kclManager.updateCodeEditor('local newer', {
      shouldExecute: false,
      shouldWriteToDisk: false,
      shouldResetCamera: false,
      shouldAddToHistory: false,
    })

    deferredRestore.resolve({
      kclSource: { text: 'checkpoint older' },
      sceneGraphDelta: {
        new_graph: [] as unknown as SceneGraphDelta['new_graph'],
        new_objects: [],
        invalidates_ids: true,
        exec_outcome: [] as unknown as SceneGraphDelta['exec_outcome'],
      },
    })
    await flushPromises()

    expect(kclManager.code).toBe('local newer')
    expect(modelingSendSpy).not.toHaveBeenCalled()
  })

  it.each(['edit', 'drag'])(
    'restores a sketch %s on undo and redo without queuing another execution',
    async (kind) => {
      const { owner, dispose } = await openMachineTestView('streamed', 'x = 0')
      const { model } = owner
      try {
        enableSketchSolveEditorExecution(model)
        const restore = vi
          .spyOn(model.rustContext, 'restoreSketchCheckpoint')
          .mockImplementation(async (id) => ({
            kclSource: { text: `x = ${id}` },
            sceneGraphDelta: createEmptySceneGraphDelta(),
          }))

        model.updateCodeEditor('x = 0', {}, { sketchCheckpointId: 0 })
        if (kind === 'drag') {
          model.updateCodeEditor('x = 1', {
            shouldAddToHistory: false,
            shouldWriteToDisk: false,
          })
        }
        model.updateCodeEditor('x = 1', {}, { sketchCheckpointId: 1 })

        model.undo()
        expect(restore).toHaveBeenCalledExactlyOnceWith(0)
        expect(model.hasPendingEditorExecution.peek()).toBe(false)

        model.redo()
        expect(restore).toHaveBeenLastCalledWith(1)
        expect(model.hasPendingEditorExecution.peek()).toBe(false)
      } finally {
        await dispose()
      }
    }
  )

  it('restores the pre-drag checkpoint when undoing a recovered drag commit', async () => {
    const baselineCode = 'baseline sketch'
    const recoveredCode = 'last good preview'
    const preDragCheckpointId = 7
    const recoveredCheckpointId = 11
    const { kclManager } = createKclManagerTestHarness(baselineCode)
    const modelingSendSpy = vi.fn()

    kclManager.modelingState = {
      matches: (value: unknown) => value === 'sketchSolveMode',
    } as any
    kclManager.modelingSend = modelingSendSpy
    ;(kclManager as any).lastCommittedCode = baselineCode
    ;(kclManager as any).lastCommittedAdditionalSpec = {
      sketchCheckpointId: preDragCheckpointId,
    }
    ;(kclManager as any).lastCommittedSketchCheckpointId = preDragCheckpointId

    const restoreSketchCheckpointSpy = vi
      .spyOn(kclManager.rustContext, 'restoreSketchCheckpoint')
      .mockResolvedValue({
        kclSource: { text: baselineCode },
        sceneGraphDelta: {
          new_graph: [] as unknown as SceneGraphDelta['new_graph'],
          new_objects: [],
          invalidates_ids: true,
          exec_outcome: [] as unknown as SceneGraphDelta['exec_outcome'],
        },
      })

    kclManager.updateCodeEditor(recoveredCode, {
      shouldExecute: false,
      shouldWriteToDisk: false,
      shouldResetCamera: false,
      shouldAddToHistory: false,
    })

    kclManager.updateCodeEditor(
      recoveredCode,
      {
        shouldExecute: false,
        shouldResetCamera: false,
      },
      {
        sketchCheckpointId: recoveredCheckpointId,
      }
    )

    expect(kclManager.code).toBe(recoveredCode)
    expect(kclManager.currentSketchCheckpointId).toBe(recoveredCheckpointId)

    kclManager.undo()
    await flushPromises()

    expect(kclManager.code).toBe(baselineCode)
    expect(kclManager.currentSketchCheckpointId).toBe(preDragCheckpointId)
    expect(restoreSketchCheckpointSpy).toHaveBeenCalledWith(preDragCheckpointId)
    expect(modelingSendSpy).toHaveBeenCalledWith({
      type: 'update sketch outcome',
      data: {
        sourceDelta: { text: baselineCode },
        sceneGraphDelta: {
          new_graph: [] as unknown as SceneGraphDelta['new_graph'],
          new_objects: [],
          invalidates_ids: true,
          exec_outcome: [] as unknown as SceneGraphDelta['exec_outcome'],
        },
        writeToDisk: true,
        addToHistory: false,
        checkpointId: preDragCheckpointId,
      },
    })
  })

  it('saves the recast source returned by a history checkpoint restore', async () => {
    vi.useFakeTimers()
    const { app, kclManager } = createKclManagerTestHarness('width = 1')
    kclManager.path = '/project/main.kcl'
    kclManager.synchronizeCurrentEditorAfterDirectGlobalReplay({
      filePath: kclManager.path,
      nextContent: 'width = 1',
      shouldSyncRust: false,
    })
    kclManager.modelingState = {
      matches: (value: unknown) => value === 'sketchSolveMode',
    } as any
    vi.spyOn(kclManager.textFileIO, 'read').mockResolvedValue('width = 1')
    const write = vi.spyOn(kclManager, 'write').mockResolvedValue(undefined)
    vi.spyOn(
      kclManager.rustContext,
      'restoreSketchCheckpoint'
    ).mockResolvedValue({
      kclSource: { text: 'width = 1\n' },
      sceneGraphDelta: {} as SceneGraphDelta,
    })
    kclManager.modelingSend = (event) => {
      if (event.type !== 'update sketch outcome') return
      kclManager.updateCodeEditor(event.data.sourceDelta.text, {
        shouldExecute: false,
        shouldWriteToDisk: event.data.writeToDisk,
        shouldAddToHistory: false,
      })
    }
    await (kclManager as any).restoreSketchCheckpointForHistory(7)
    await vi.advanceTimersByTimeAsync(1_500)
    expect(write).toHaveBeenCalledExactlyOnceWith('width = 1\n')
    expect(kclManager.hasUnsavedLocalChanges()).toBe(false)
    await app.dispose()
  })

  it('drops stale ast-driven editor rewrites when the document changed while waiting', async () => {
    const { kclManager } = createKclManagerTestHarness('x = 1')
    const originalWasmPromise = kclManager.wasmInstancePromise
    const deferredWasm =
      Promise.withResolvers<Awaited<typeof originalWasmPromise>>()
    const ast = await kclManager.safeParse('x = 2')

    if (ast === null) {
      throw new Error('Expected test KCL to parse')
    }

    kclManager.wasmInstancePromise = deferredWasm.promise

    const pendingRewrite = kclManager.updateEditorWithAstAndWriteToFile(ast, {
      shouldExecute: false,
      shouldWriteToDisk: false,
    })

    kclManager.updateCodeEditor('local newer', {
      shouldExecute: false,
      shouldWriteToDisk: false,
      shouldResetCamera: false,
      shouldAddToHistory: false,
    })

    deferredWasm.resolve(await originalWasmPromise)
    await pendingRewrite

    expect(kclManager.code).toBe('local newer')
  })

  it('allows ast-driven editor rewrites to survive intermediate programmatic updates when requested', async () => {
    const { kclManager } = createKclManagerTestHarness('x = 1')
    const originalWasmPromise = kclManager.wasmInstancePromise
    const deferredWasm =
      Promise.withResolvers<Awaited<typeof originalWasmPromise>>()
    const ast = await kclManager.safeParse('x = 2')

    if (ast === null) {
      throw new Error('Expected test KCL to parse')
    }

    kclManager.wasmInstancePromise = deferredWasm.promise

    const pendingRewrite = kclManager.updateEditorWithAstAndWriteToFile(ast, {
      shouldExecute: false,
      shouldWriteToDisk: false,
      allowProgrammaticDocumentChanges: true,
    })

    kclManager.updateCodeEditor('intermediate programmatic', {
      shouldExecute: false,
      shouldWriteToDisk: false,
      shouldResetCamera: false,
      shouldAddToHistory: false,
    })

    deferredWasm.resolve(await originalWasmPromise)
    await pendingRewrite

    expect(kclManager.code.trim()).toBe('x = 2')
  })

  it('skips disk writes when the on-disk file changed since the last sync', async () => {
    vi.useFakeTimers()

    const path = '/tmp/kcl-manager-cas-write-test.kcl'
    const { kclManager } = createKclManagerTestHarness('disk base')
    const writeSpy = vi.spyOn(kclManager, 'write').mockResolvedValue(undefined)

    kclManager.path = path
    ;(kclManager as any).markFileCodeAsSynced('disk base')
    kclManager.engineCommandManager.started = true

    vi.spyOn(kclManager.textFileIO, 'read').mockResolvedValue('external newer')

    kclManager.updateCodeEditor('local newer', {
      shouldExecute: false,
      shouldWriteToDisk: true,
      shouldResetCamera: false,
    })

    await vi.advanceTimersByTimeAsync(1_500)

    expect(writeSpy).not.toHaveBeenCalled()
    expect(kclManager.code).toBe('local newer')
    expect((kclManager as any).hasUnsavedLocalChanges()).toBe(true)
  })

  it('reports when a flush cannot persist unsaved changes', async () => {
    const path = '/tmp/kcl-manager-flush-conflict-test.kcl'
    const { kclManager } = createKclManagerTestHarness('disk base')
    const writeSpy = vi.spyOn(kclManager, 'write').mockResolvedValue(undefined)

    kclManager.path = path
    ;(kclManager as any).markFileCodeAsSynced('disk base')
    vi.spyOn(kclManager.textFileIO, 'read').mockResolvedValue('external newer')

    kclManager.updateCodeEditor('local newer', {
      shouldExecute: false,
      shouldWriteToDisk: true,
      shouldResetCamera: false,
    })

    await expect(kclManager.flushWriteToFile()).resolves.toBe(false)
    expect(writeSpy).not.toHaveBeenCalled()
    expect((kclManager as any).hasUnsavedLocalChanges()).toBe(true)
  })

  it('does not recreate a missing empty file when there is nothing to flush', async () => {
    const path = '/tmp/renamed-empty-file.kcl'
    const { kclManager } = createKclManagerTestHarness('')
    const readSpy = vi.spyOn(kclManager.textFileIO, 'read')
    const writeSpy = vi.spyOn(kclManager.textFileIO, 'write')

    kclManager.path = path
    ;(kclManager as any).markFileCodeAsSynced('')

    await expect(kclManager.flushWriteToFile()).resolves.toBe(true)
    expect(readSpy).not.toHaveBeenCalled()
    expect(writeSpy).not.toHaveBeenCalled()
  })

  it.each(['success', 'failure'] as const)(
    'adopts cloud contents and ignores superseded save completion (%s)',
    async (outcome) => {
      vi.useFakeTimers()
      const { kclManager } = createKclManagerTestHarness('base')
      kclManager.path = '/cloud/project/main.kcl'
      kclManager.synchronizeCurrentEditorAfterDirectGlobalReplay({
        filePath: kclManager.path,
        nextContent: 'base',
        shouldSyncRust: false,
      })
      kclManager.engineCommandManager.started = true
      vi.spyOn(kclManager.textFileIO, 'read').mockResolvedValue('base')
      const gate = Promise.withResolvers<undefined>()
      const write = vi
        .spyOn(kclManager, 'write')
        .mockReturnValueOnce(gate.promise)
      commitEditorBuffer(kclManager, 'submitted edit')
      await vi.advanceTimersByTimeAsync(1_500)
      expect(write).toHaveBeenCalledOnce()
      commitEditorBuffer(kclManager, 'queued stale edit')
      kclManager.adoptStorageSnapshot('/cloud/project', 'cloud truth')
      await vi.advanceTimersByTimeAsync(7_000)
      if (outcome === 'success') gate.resolve(undefined)
      else gate.reject(new Error('Superseded save failed'))
      await vi.advanceTimersByTimeAsync(0)
      expect(kclManager.code).toBe('cloud truth')
      expect(kclManager.hasUnsavedLocalChanges()).toBe(false)
      expect(kclManager.saveState.value).toBe('saved')
      await kclManager.flushWriteToFile()
      expect(write).toHaveBeenCalledOnce()
    }
  )

  it('reports KCL autosave failures without including source or path', async () => {
    const path = '/tmp/kcl-manager-reporting-test.kcl'
    const newCode = 'local edits'
    const { kclManager } = createKclManagerTestHarness('disk base')
    const error = new Error('disk write failed')

    kclManager.path = path
    kclManager.synchronizeCurrentEditorAfterDirectGlobalReplay({
      filePath: path,
      nextContent: 'disk base',
      shouldSyncRust: false,
    })
    setEditorBuffer(kclManager, newCode)
    vi.spyOn(kclManager.textFileIO, 'read').mockResolvedValue('disk base')
    vi.spyOn(kclManager, 'write').mockRejectedValue(error)

    await expect(kclManager.flushWriteToFile()).rejects.toBe(error)

    expect(clientErrorMocks.reportFileOperationError).toHaveBeenCalledWith({
      error,
      operation: 'save_kcl_file',
      risk: 'write',
      source: 'KclManager',
      extra: {
        phase: 'write',
        hasUnsavedChanges: true,
        contentLength: newCode.length,
      },
    })
    expect(
      JSON.stringify(clientErrorMocks.reportFileOperationError.mock.calls)
    ).not.toContain(path)
    expect(
      JSON.stringify(clientErrorMocks.reportFileOperationError.mock.calls)
    ).not.toContain(newCode)
  })

  it('does not report KCL autosave writes after the file was removed', async () => {
    const path = '/tmp/kcl-manager-removed-test.kcl'
    const newCode = 'local edits'
    const { kclManager } = createKclManagerTestHarness('disk base')
    const error = Object.assign(new Error('file was removed'), {
      code: 'ENOENT',
    })

    kclManager.path = path
    kclManager.synchronizeCurrentEditorAfterDirectGlobalReplay({
      filePath: path,
      nextContent: 'disk base',
      shouldSyncRust: false,
    })
    setEditorBuffer(kclManager, newCode)
    vi.spyOn(kclManager.textFileIO, 'read').mockResolvedValue('disk base')
    vi.spyOn(kclManager, 'write').mockRejectedValue(error)

    await expect(kclManager.flushWriteToFile()).rejects.toBe(error)

    expect(clientErrorMocks.reportFileOperationError).not.toHaveBeenCalled()
  })

  it.each([
    { cloud: false, contents: 'original saved contents' },
    { cloud: false, contents: 'newer contents from another device' },
    { cloud: true, contents: 'original saved contents' },
    { cloud: true, contents: 'newer contents from another device' },
  ])(
    'opens saved contents instead of a persisted draft (cloud: $cloud, contents: $contents)',
    async ({ cloud, contents }) => {
      vi.useFakeTimers()
      const path = '/project/main.kcl'
      const { app, kclManager } = createKclManagerTestHarness()
      kclManager.systemDeps.project = signal(
        createProjectForTest('/project', {
          cloudProjectId: cloud ? 'remote' : undefined,
        })
      )
      localStorage.setItem(
        getRecoverySnapshotKey(path),
        JSON.stringify({
          version: 1,
          path,
          code: 'older offline draft',
          diskCode: 'original saved contents',
          savedAt: new Date().toISOString(),
        })
      )
      localStorage.setItem('kclRecovery:/unopened/main.kcl', 'obsolete draft')
      localStorage.setItem('unrelated-setting', 'keep')
      const download = Promise.withResolvers<string>()
      vi.spyOn(kclManager.textFileIO, 'read').mockReturnValueOnce(
        download.promise
      )
      const write = vi
        .spyOn(kclManager.textFileIO, 'write')
        .mockResolvedValue(undefined)
      const opening = KclManager.fromFile(
        new File(path, kclManager.textFileIO, 99),
        kclManager.systemDeps
      )
      await vi.advanceTimersByTimeAsync(7_000)
      expect(write).not.toHaveBeenCalled()
      download.resolve(contents)
      const reopened = await opening
      expect(reopened.code).toBe(contents)
      expect(reopened.hasUnsavedLocalChanges()).toBe(false)
      expect(localStorage.getItem(getRecoverySnapshotKey(path))).toBeNull()
      expect(localStorage.getItem('kclRecovery:/unopened/main.kcl')).toBeNull()
      expect(localStorage.getItem('unrelated-setting')).toBe('keep')

      // Subsequent saves must preserve the contents loaded from storage.
      vi.spyOn(reopened.textFileIO, 'read').mockResolvedValue(contents)
      setEditorBuffer(reopened, `${contents}\n// next edit`)
      const saving = reopened.writeToFile()
      await vi.advanceTimersByTimeAsync(1_500)
      await saving
      expect(write).toHaveBeenCalledExactlyOnceWith(
        path,
        `${contents}\n// next edit`
      )
      reopened.close()
      await app.dispose()
    }
  )

  it.each([false, true])(
    'keeps unsaved edits only in memory (cloud: %s)',
    async (cloud) => {
      vi.useFakeTimers()
      const path = '/project/main.kcl'
      const { app, kclManager } = createKclManagerTestHarness('saved contents')
      kclManager.path = path
      kclManager.systemDeps.project = signal(
        createProjectForTest('/project', {
          cloudProjectId: cloud ? 'remote' : undefined,
        })
      )
      setEditorBuffer(kclManager, 'offline edit')
      await vi.advanceTimersByTimeAsync(7_000)
      expect(kclManager.code).toBe('offline edit')
      expect(kclManager.hasUnsavedLocalChanges()).toBe(true)
      expect(localStorage.getItem(getRecoverySnapshotKey(path))).toBeNull()
      kclManager.close()
      expect(localStorage.getItem(getRecoverySnapshotKey(path))).toBeNull()
      await app.dispose()
    }
  )

  it.each([
    { draft: 'unsaved edit', cloud: 'newer cloud edit', warns: true },
    { draft: 'unsaved edit', cloud: undefined, warns: true },
    { draft: 'accepted edit', cloud: 'accepted edit', warns: false },
    { draft: 'base', cloud: 'newer cloud edit', warns: false },
  ])(
    'explains cloud replacement only when unsaved contents differ: $draft / $cloud',
    async ({ draft, cloud, warns }) => {
      const { app, kclManager } = createKclManagerTestHarness('base')
      kclManager.path = '/cloud/project/main.kcl'
      kclManager.synchronizeCurrentEditorAfterDirectGlobalReplay({
        filePath: kclManager.path,
        nextContent: 'base',
        shouldSyncRust: false,
      })
      setEditorBuffer(kclManager, draft)
      kclManager.adoptStorageSnapshot('/cloud/project', cloud)
      expect(kclManager.code).toBe(cloud ?? '')
      expect(kclManager.hasUnsavedLocalChanges()).toBe(false)
      if (warns)
        expect(toastMocks.error).toHaveBeenCalledExactlyOnceWith(
          'This project changed in the cloud. The latest cloud version replaced your unsaved edits.',
          { id: 'cloud-project-conflict' }
        )
      else expect(toastMocks.error).not.toHaveBeenCalled()
      await app.dispose()
    }
  )
})

describe('reconnect execution queue', () => {
  afterEach(() => vi.restoreAllMocks())

  it('releases execution tracking when execution setup throws', async () => {
    const { kclManager } = createKclManagerTestHarness()
    const manager = kclManager.engineCommandManager
    manager.started = true
    const finish = vi.fn()
    vi.spyOn(manager, 'trackExecution').mockReturnValue(finish)
    vi.spyOn(kclManager, 'setSketchSolveDiagnostics').mockImplementation(() => {
      throw new Error('execution setup failed')
    })
    await expect(kclManager.executeAst()).rejects.toThrow(
      'execution setup failed'
    )
    expect(finish).toHaveBeenCalledOnce()
    manager.started = false
    kclManager.isExecuting = false
  })

  it('queues edits without interrupting the running execution', async () => {
    const { kclManager } = createKclManagerTestHarness()
    const manager = kclManager.engineCommandManager
    manager.started = true
    vi.spyOn(manager, 'isReconnectPending', 'get').mockReturnValue(true)
    const reject = vi.spyOn(manager, 'rejectAllModelingCommands')
    kclManager.isExecuting = true
    const args = { ast: createEmptyAst() }
    await kclManager.executeAst(args)
    expect(kclManager.executeIsStale).toBe(args)
    expect(manager.executionIsStale).toBe(false)
    expect(reject).not.toHaveBeenCalled()
    expect(kclManager.isExecuting).toBe(true)
    manager.started = false
    kclManager.executeIsStale = null
    kclManager.isExecuting = false
  })

  it('discards a queued AST if a file update replaces its source before the engine is idle', async () => {
    const prefix = '@settings(kclVersion = 3.0)\n'
    const { app, kclManager } = createKclManagerTestHarness(
      prefix + 'height = 10'
    )
    try {
      const manager = kclManager.engineCommandManager
      manager.started = true
      const ast = await kclManager.safeParse(kclManager.code)
      if (!ast) expect.fail('Expected the original source to parse')
      kclManager.isExecuting = true
      await kclManager.executeAst({ ast })
      const replay = vi
        .spyOn(kclManager, 'executeAst')
        .mockResolvedValue(undefined)
      setEditorBuffer(kclManager, prefix + 'height = 20')
      kclManager.isExecuting = false
      expect(replay).not.toHaveBeenCalled()
      expect(kclManager.executeIsStale).toBeNull()
    } finally {
      await app.dispose()
    }
  })

  it('does not start the queued execution while reconnect is pending', () => {
    const { kclManager } = createKclManagerTestHarness()
    vi.spyOn(
      kclManager.engineCommandManager,
      'isReconnectPending',
      'get'
    ).mockReturnValue(true)
    const execute = vi
      .spyOn(kclManager, 'executeAst')
      .mockResolvedValue(undefined)
    const args = { ast: createEmptyAst() }
    kclManager.executeIsStale = args
    kclManager.isExecuting = false
    expect(execute).not.toHaveBeenCalled()
    expect(kclManager.executeIsStale).toBe(args)
    kclManager.executeIsStale = null
  })

  it('discards queued work before resetting execution during panic cleanup', () => {
    const { kclManager } = createKclManagerTestHarness()
    const execute = vi
      .spyOn(kclManager, 'executeAst')
      .mockResolvedValue(undefined)
    kclManager.isExecuting = true
    kclManager.executeIsStale = { ast: createEmptyAst() }
    kclManager.executeAstCleanUp()
    expect(execute).not.toHaveBeenCalled()
    expect(kclManager.executeIsStale).toBeNull()
    expect(kclManager.isExecuting).toBe(false)
  })
})

it('finishes editor execution before notifying scene renderers', async () => {
  const { app, kclManager } = createKclManagerTestHarness()
  const completionStates: boolean[] = []
  kclManager.engineCommandManager.started = true
  vi.spyOn(kclManager.rustContext, 'execute').mockResolvedValue(
    kclManager.execState
  )
  kclManager.addEventListener('execution-done', () => {
    completionStates.push(kclManager.isExecuting)
  })
  try {
    await kclManager.executeAst({ ast: createEmptyAst() })
    expect(completionStates).toEqual([false])
  } finally {
    await app.dispose()
  }
})

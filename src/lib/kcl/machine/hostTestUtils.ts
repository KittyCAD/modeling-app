import {
  createLocalExecutions,
  localView,
} from '@src/lib/kcl/scene/localExecution'
import { ConnectionManager } from '@src/lib/engineConnection/connectionManager'
import { legacyLocalRendererHost } from '@src/clientSideScene/localRenderer/legacyHost'
import { requireSuccess } from '@src/lib/editors/testViews'
import { encode } from '@msgpack/msgpack'
import { signal } from '@preact/signals-core'
import { Registry, factory, contribute, provide } from 'plankton'
import { assert, vi } from 'vitest'
import type { WebSocketResponse } from '@kittycad/lib'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import type { MachineManager } from '@src/lib/MachineManager'
import type { LegacyProjectMetadata } from '@src/lib/project'
import type { ScenePresentation } from '@src/lib/kcl/scene/connection'
import type { MachineSceneResource } from '@src/lib/kcl/scene/open'
import { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import {
  buildTheWorldAndNoEngineConnection,
  createSettledUserFeaturesForTest,
} from '@src/unitTestUtils'
import {
  modelingTestContext,
  modelingBehaviorTestContext,
} from '@src/lib/kcl/modeling/testContext'
import { createKclRuntime } from '@src/lib/kcl/execution/runtime'
import { createExecutorOutput } from '@src/lib/executors/output'
import { createScenePresentationPreferences } from '@src/lib/kcl/scene/presentationPreferences'
import { createKclSceneSelection } from '@src/lib/kcl/scene/sceneSelection'
import { openMachineModelingOwner } from '@src/lib/kcl/machine/host'
import { createCommandsExtension } from '@src/registry/extensions/commands'
import {
  commandSystemService,
  contextualCommandsService,
} from '@src/registry/contracts/commands'
import { wasmPromiseFacet } from '@src/registry/contracts/wasm'
import {
  keymapService,
  keymapScopesFacet,
  provideKeymapItem,
} from '@src/registry/contracts/keymap'
import keymapExtension from '@src/registry/extensions/keymap'
import {
  fileOperationsService,
  type FileOperationsRegistryService,
} from '@src/registry/contracts/fileOperations'

async function commandEnvironment(
  wasm: ModuleType,
  manager: MachineManager,
  fileOperations: FileOperationsRegistryService
) {
  const registry = new Registry()
  await registry.configure([
    keymapExtension,
    [provide(fileOperationsService, fileOperations)],
    [
      provideKeymapItem({
        id: 'test.extrude',
        title: 'Extrude',
        source: 'test',
        when: ['mode-modeling'],
        keystrokes: ['e'],
        command: 'modeling:Extrude',
      }),
    ],
    createCommandsExtension(
      factory({ create: () => ({ exports: { manager } }) })
    ),
    [[contribute(wasmPromiseFacet, () => Promise.resolve(wasm))]],
  ])
  return {
    commands: registry.required(commandSystemService),
    contextualCommands: registry.required(contextualCommandsService),
    keymap: registry.required(keymapService),
    keymapScopes: registry.observe(keymapScopesFacet),
    dispose: async () => await registry.dispose(),
  }
}

/** Open the real native runtime and modeling actors with an in-memory document.
 * Engine replies are synthetic: these tests cover editing ownership and UI routing,
 * not Zoo geometry or transport correctness. The returned disposer owns this world.
 */
export async function openMachineTestView(
  presentation: ScenePresentation = 'streamed',
  code = '@settings(kclVersion = 3.0)\nanswer = 42',
  {
    linked = false,
    sharedCommands,
    sourcePath = '/main.kcl',
    imports = {},
    activeViewVisibility,
  }: {
    linked?: boolean
    sharedCommands?: Awaited<ReturnType<typeof commandEnvironment>>
    sourcePath?: string
    imports?: Record<string, string>
    activeViewVisibility?: () => Record<string, boolean> | undefined
  } = {}
) {
  await moduleFsViaModuleImport({ type: StorageName.NodeFS, options: {} })
  const world = await buildTheWorldAndNoEngineConnection()
  // This transport only simulates individual modeling commands and batches.
  world.settingsActor.getSnapshot().context.modeling.executeKclOnEngine.user = false
  // The harness's original manager lends the scene, not its sketch-owned objects.
  world.kclManager.sceneEntitiesManager.sketchSolveGroup.removeFromParent()
  world.kclManager.sceneEntitiesManager.intersectionPlane.removeFromParent()
  // The integration suite's WebGL mock omits clearing; retain real scene lifecycle/actions.
  world.sceneInfra.renderer.clear = vi.fn()
  world.sceneInfra.renderer.forceContextLoss = vi.fn()
  vi.spyOn(world.engineCommandManager, 'sendSceneCommand').mockImplementation(
    async (request) => {
      if (request.type === 'modeling_cmd_batch_req')
        return {
          success: true,
          request_id: request.batch_id,
          resp: {
            type: 'modeling_batch',
            data: {
              responses: Object.fromEntries(
                request.requests.map((item) => [
                  item.cmd_id,
                  { response: { type: item.cmd.type } },
                ])
              ),
            },
          },
        } as WebSocketResponse
      if (request.type === 'modeling_cmd_req')
        return {
          success: true,
          request_id: request.cmd_id,
          resp: {
            type: 'modeling',
            data: { modeling_response: { type: request.cmd.type, data: {} } },
          },
        } as WebSocketResponse
      return null
    }
  )
  const view = modelingTestContext(presentation)
  view.editor.src.value = sourcePath
  view.editor.dispatch({
    changes: { from: 0, to: view.editor.state.doc.length, insert: code },
  })
  view.context.executor = {
    ...view.context.executor,
    output: signal(
      createExecutorOutput({
        contents: code,
        src: '/main.kcl',
        running: false,
      })
    ),
  }
  const preferences = createScenePresentationPreferences(
    () => view.context.settings.current.value
  )
  if (presentation === 'local')
    vi.spyOn(world.engineCommandManager, 'geometryOnly', 'get').mockReturnValue(
      true
    )
  const getObjectsHidden = vi.fn<ConnectionManager['getObjectsHidden']>()
  const setObjectsHidden = vi
    .fn<ConnectionManager['setObjectsHidden']>()
    .mockResolvedValue(undefined)
  const createRuntime = () =>
    createKclRuntime(
      Promise.resolve(world.instance),
      {
        engineSessionId: undefined,
        geometryOnly: presentation === 'local',
        getObjectsHidden,
        setObjectsHidden,
        tearDown: vi.fn(),
        startNewSession: async () => {},
        executionIsStale: false,
        rejectAllModelingCommands: vi.fn(),
        trackExecution: () => () => {},
        waitForAllModelingCommands: async () => [],
        fireModelingCommandFromWasm: () => undefined,
        sendModelingCommandFromWasm: async (
          id: string,
          _range: string,
          json: string
        ) => {
          const command = JSON.parse(json)
          if (command.type === 'modeling_cmd_batch_req')
            return encode({
              success: true,
              request_id: id,
              resp: {
                type: 'modeling_batch',
                data: {
                  responses: Object.fromEntries(
                    command.requests.map((request: { cmd_id: string }) => [
                      request.cmd_id,
                      { response: { type: 'empty' } },
                    ])
                  ),
                },
              },
            })
          return encode({
            success: true,
            request_id: id,
            resp: {
              type: 'modeling',
              data: { modeling_response: { type: 'empty' } },
            },
          })
        },
      },
      () => ({})
    )
  const open = async () => ({
    manager: new ConnectionManager({ settingsActor: world.settingsActor }),
    connection: {
      id: 'local',
      presentation: 'local' as const,
      mediaStream: undefined,
      send: vi.fn(),
      resize: vi.fn(),
      attachVideo: vi.fn(),
      dispose: vi.fn(),
    },
    runtime: await createRuntime(),
    release: async (cleanup: Promise<void>) => cleanup,
  })
  const acquire = createLocalExecutions()
  const acquireView = async () =>
    requireSuccess(
      await acquire(
        view.context.executor,
        world.instance,
        undefined,
        undefined,
        open,
        view.editor.signal,
        () => ''
      )
    )
  const [shared, sibling] = linked
    ? await Promise.all([acquireView(), acquireView()])
    : []
  const area = shared
    ? localView(
        shared.shared,
        world.engineCommandManager,
        open,
        view.editor.signal
      )
    : undefined
  const native = area?.runtime ?? (await createRuntime())
  await native.execute({
    src: sourcePath,
    files: new Map(
      Object.entries({ ...imports, [sourcePath]: code }).map(
        ([path, contents]) => [path, new TextEncoder().encode(contents)]
      )
    ),
  })
  const picking = createKclSceneSelection(
    world.engineCommandManager,
    world.sceneInfra,
    native
  )
  picking.selection.setModel({ sceneId: Symbol(), executionId: Symbol() })
  const scene: MachineSceneResource = {
    ...view.resource,
    sceneInfra: world.sceneInfra,
    runtime: native,
    localHost: activeViewVisibility
      ? { ...legacyLocalRendererHost(world.kclManager), activeViewVisibility }
      : undefined,
    selection: picking.selection,
    machineInput: {
      manager: world.engineCommandManager,
      handoffPicking: picking.handoff,
      rejoin: area?.rejoin,
    },
    resize: async () => {},
    frameModel: async () => {},
    isConnected: () => true,
    resume: () => {},
    applySettings: async () => {},
    dispose: async () => {},
    commands: world.engineCommandManager,
    preferences,
  }
  view.context.session.resource.value = scene
  // Keep the real settings actor used by SceneInfra and the borrowed native adapter.
  view.context.settings.actor = world.settingsActor
  view.context.wasm = Promise.resolve(world.instance)
  const invalidated = vi.fn(async () => {})
  const commandEnv =
    sharedCommands ??
    (await commandEnvironment(
      world.instance,
      world.machineManager,
      world.kclManager.systemDeps.fileOperations
    ))
  const deps = {
    commands: commandEnv.commands,
    contextualCommands: commandEnv.contextualCommands,
    keymapTree: commandEnv.keymap.keymap,
    keymapScopes: commandEnv.keymapScopes,
    fileOperations: world.kclManager.systemDeps.fileOperations,
    kclExecutionSettings: world.kclManager.systemDeps.kclExecutionSettings,
    userFeatures: { ...createSettledUserFeaturesForTest(), has: () => false },
    machineManager: world.machineManager,
    project: signal<LegacyProjectMetadata | undefined>(undefined),
    projectPath: signal(''),
  }
  const behavior = {
    ...modelingBehaviorTestContext(view.context),
    previewTools: view.previewTools,
  }
  const result = await openMachineModelingOwner(
    behavior,
    scene,
    deps,
    invalidated
  )
  assert(!(result instanceof Error), `Unable to open test owner: ${result}`)
  return {
    owner: result,
    behavior,
    deps,
    native,
    view,
    scene,
    picking,
    invalidated,
    commandEnv,
    getObjectsHidden,
    setObjectsHidden,
    dispose: async () => {
      await result.dispose()
      if (!sharedCommands) await commandEnv.dispose()
      picking.dispose()
      await native.dispose()
      await shared?.release()
      await sibling?.release()
      preferences.dispose()
      view.dispose()
      world.kclManager.close()
      world.sceneInfra.dispose()
      world.rustContext.destroy()
      world.commandBarActor.stop()
      world.settingsActor.stop()
    },
  }
}

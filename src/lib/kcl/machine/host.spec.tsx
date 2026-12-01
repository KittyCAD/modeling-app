import { browserSaveFile } from '@src/lib/browserSaveFile'
import { createMachineProjectMetadata } from '@src/lib/kcl/machine/projectMetadata'
import { createProjectSessionService } from '@src/lib/projectSession/next/session'
import type { LegacyProjectMetadata } from '@src/lib/project'
import type { ActorRefFrom } from 'xstate'
import type { sketchSolveMachine } from '@src/machines/sketchSolve/sketchSolveDiagram'
import { Suspense } from 'react'
import { MachineModelingView } from '@src/lib/kcl/machine/View'
import {
  KCL_RENDER_COMMAND,
  KCL_RENDER_SCOPE,
} from '@src/lib/kcl/registry/renderCommands'
import { Registry, factory, contribute, provide } from 'plankton'
import { createCommandsExtension } from '@src/registry/extensions/commands'
import {
  commandSystemService,
  contextualCommandsService,
} from '@src/registry/contracts/commands'
import { wasmPromiseFacet } from '@src/registry/contracts/wasm'
import type { MachineManager } from '@src/lib/MachineManager'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'

import {
  SKETCH_SOLVE_GROUP,
  RAYCASTABLE_PLANE,
} from '@src/clientSideScene/sceneUtils'
import {
  act,
  fireEvent,
  render,
  screen,
  within,
  cleanup as cleanupReact,
} from '@testing-library/react'
import { KclScene } from '@src/lib/kcl/modeling/KclScene'
import { KclManagerEvents } from '@src/lang/KclManager'
import { useApp, useSingletons } from '@src/lib/boot'
import { createScenePresentationPreferences } from '@src/lib/kcl/scene/presentationPreferences'
import { createExecutorOutput } from '@src/lib/executors/output'
import type { ScenePresentation } from '@src/lib/kcl/scene/connection'
import type { WebSocketResponse } from '@kittycad/lib'
import { Vector2, Vector3, Sprite } from 'three'
import { Themes } from '@src/lib/theme'
import { SKETCH_SOLVE_ORIGIN_SPRITE } from '@src/machines/sketchSolve/originSprite'
import { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import { encode } from '@msgpack/msgpack'
import { signal } from '@preact/signals-core'
import { assert, expect, it, vi } from 'vitest'
vi.mock('@src/lib/browserSaveFile', () => ({
  browserSaveFile: vi.fn(async () => {}),
}))
vi.mock('@src/lib/boot', () => ({
  app: {},
  useApp: vi.fn(),
  useSingletons: vi.fn(),
}))
import {
  buildTheWorldAndNoEngineConnection,
  createSettledUserFeaturesForTest,
} from '@src/unitTestUtils'
import { createKclRuntime } from '@src/lib/kcl/execution/runtime'
import {
  modelingTestContext,
  modelingBehaviorTestContext,
} from '@src/lib/kcl/modeling/testContext'
import {
  machineBehavior,
  machinePresentation,
} from '@src/lib/kcl/machine/behavior'
import { createKclSceneSelection } from '@src/lib/kcl/scene/sceneSelection'
import {
  openMachineModelingOwner,
  createMachineModelingHost,
} from '@src/lib/kcl/machine/host'
import {
  KEYMAP_SCHEMA_VERSION,
  findKeymapItemForCommand,
  keymapService,
  keymapScopesFacet,
  provideKeymapItem,
} from '@src/registry/contracts/keymap'
import keymapExtension from '@src/registry/extensions/keymap'
import {
  fileOperationsService,
  type FileOperationsRegistryService,
} from '@src/registry/contracts/fileOperations'

vi.mock('@src/registry/extensions/keymap/persistence', () => ({
  readUserKeymapFile: async () => ({ version: 2, bindings: [] }),
  writeUserKeymapFile: async () => {},
}))
import type { MachineSceneResource } from '@src/lib/kcl/scene/open'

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

async function fixture(
  presentation: ScenePresentation = 'streamed',
  code = '@settings(kclVersion = 3.0)\nanswer = 42',
  sharedCommands?: Awaited<ReturnType<typeof commandEnvironment>>,
  imports: Record<string, string> = {},
  sourcePath = '/main.kcl'
) {
  await moduleFsViaModuleImport({ type: StorageName.NodeFS, options: {} })
  const world = await buildTheWorldAndNoEngineConnection()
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
      createExecutorOutput({ contents: code, src: '/main.kcl', running: false })
    ),
  }
  const preferences = createScenePresentationPreferences(
    () => view.context.settings.current.value
  )
  if (presentation === 'local')
    vi.spyOn(world.engineCommandManager, 'geometryOnly', 'get').mockReturnValue(
      true
    )
  const native = await createKclRuntime(
    Promise.resolve(world.instance),
    {
      engineSessionId: undefined,
      startNewSession: async () => {},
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
  await native.execute({
    src: sourcePath,
    files: new Map([
      [
        sourcePath,
        new TextEncoder().encode(view.context.executor.editor.contents.peek()),
      ],
      ...Object.entries(imports).map(([path, code]): [string, Uint8Array] => [
        path,
        new TextEncoder().encode(code),
      ]),
    ]),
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
    localHost: undefined,
    selection: picking.selection,
    machineInput: {
      manager: world.engineCommandManager,
      handoffPicking: picking.handoff,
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
  const behavior = modelingBehaviorTestContext(view.context)
  const result = await openMachineModelingOwner(
    behavior,
    scene,
    deps,
    invalidated
  )
  if (result instanceof Error) throw result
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
    dispose: async () => {
      await result.dispose()
      if (!sharedCommands) await commandEnv.dispose()
      picking.dispose()
      await native.dispose()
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

it('starts the real machine with a borrowed scene and shared document, and releases picking on close', async () => {
  const first = await fixture(),
    second = await fixture()
  try {
    expect(first.owner.model.sceneInfra).toBe(first.scene.sceneInfra)
    expect(first.owner.modelingSnapshot.peek().matches('idle')).toBe(true)
    expect(first.scene.selection.pickingEnabled.peek()).toBe(true)
    first.owner.actor.send({
      type: 'Set selection',
      data: {
        selectionType: 'enginePrimitiveSelection',
        selection: {
          type: 'enginePrimitive',
          entityId: 'native-edge',
          primitiveIndex: 0,
          primitiveType: 'edge',
        },
      },
    })
    expect(first.owner.selection.items.peek()).toEqual([
      expect.objectContaining({
        kind: 'engine-primitive',
        selection: expect.objectContaining({ entityId: 'native-edge' }),
      }),
    ])
    expect(second.owner.selection.items.peek()).toEqual([])
    first.owner.selection.clear()
    expect(first.owner.selection.items.peek()).toEqual([])
    const dialog = first.scene.selection.beginPicking({ arguments: [] })
    if (dialog instanceof Error) throw dialog
    first.scene.sceneInfra.modelingSend({ type: 'Enter sketch' })
    expect(first.owner.modelingSnapshot.peek().matches('idle')).toBe(true)
    dialog.close()
    first.owner.actor.send({ type: 'Enter sketch' })
    expect(first.owner.modelingSnapshot.peek().matches('Sketch no face')).toBe(
      true
    )
    expect(second.owner.modelingSnapshot.peek().matches('idle')).toBe(true)
    first.owner.actor.send({ type: 'Cancel' })
    expect(first.owner.modelingSnapshot.peek().matches('idle')).toBe(true)
    first.owner.model.updateCodeEditor(
      '@settings(kclVersion = 3.0)\nanswer = 84',
      { shouldWriteToDisk: false, shouldSyncRust: false }
    )
    expect(first.view.context.executor.editor.contents.peek()).toContain(
      'answer = 84'
    )
    expect(second.view.context.executor.editor.contents.peek()).toContain(
      'answer = 42'
    )
    expect(first.invalidated).not.toHaveBeenCalled()
    first.owner.model.undo()
    expect(first.view.context.executor.editor.contents.peek()).toContain(
      'answer = 42'
    )
    await first.owner.dispose()
    expect(first.scene.selection.pickingEnabled.peek()).toBe(true)
    first.owner.model.updateCodeEditor('stale callback')
    expect(first.view.context.executor.editor.contents.peek()).toContain(
      'answer = 42'
    )
  } finally {
    await first.dispose()
    await second.dispose()
  }
})

it.each(['streamed', 'local'] as const)(
  'uses the legacy Circle child with undoable native edits in %s presentation',
  async (presentation) => {
    const unit = presentation === 'local' ? 'in' : 'mm'
    const view = await fixture(
      presentation,
      `@settings(kclVersion = 3.0, defaultLengthUnit = ${unit})\nanswer = 42`
    )
    try {
      const { owner } = view
      owner.actor.send({ type: 'Enter sketch' })
      const plane = owner.rust.defaultPlanes?.xy
      expect(plane).toBeDefined()
      owner.actor.send({ type: 'Select sketch solve plane', data: plane! })
      await vi.waitFor(
        () =>
          expect(owner.modelingSnapshot.peek().matches('sketchSolveMode')).toBe(
            true
          ),
        { timeout: 10000 }
      )
      const before = view.view.context.executor.editor.contents.peek()
      const attached = vi.spyOn(owner.scene.sceneInfra, 'setCallbacks')
      owner.actor.send({ type: 'equip tool', data: { tool: 'circleTool' } })
      for (const x of [10, 20]) {
        const click = attached.mock.lastCall?.[0].onClick
        expect(click).toBeDefined()
        const mouseEvent = new MouseEvent('click', {
          button: 0,
          shiftKey: true,
        })
        Object.defineProperty(mouseEvent, 'which', { value: 1 })
        await click!({
          wasmInstance: owner.modelingSnapshot.peek().context.wasmInstance,
          mouseEvent,
          intersectionPoint: {
            twoD: new Vector2(x, 10),
            threeD: new Vector3(x, 10, 0),
          },
          intersects: [],
        })
        await vi.waitFor(() => {
          expect(
            owner.sketchSnapshot.peek()?.context.childTool?.getSnapshot().value
          ).toBe(x === 10 ? 'Showing radius preview' : 'ready for center click')
        })
      }
      await vi.waitFor(() =>
        expect(view.view.context.executor.editor.contents.peek()).toContain(
          'circle('
        )
      )
      expect(view.view.editor.contents.peek()).toContain(`var 10${unit}`)
      owner.model.undo()
      await vi.waitFor(() =>
        expect(view.view.context.executor.editor.contents.peek()).toBe(before)
      )
      owner.model.redo()
      await vi.waitFor(() =>
        expect(view.view.context.executor.editor.contents.peek()).toContain(
          'circle('
        )
      )
      await owner.dispose()
      expect(view.view.editor.undo()).toBe(true)
      expect(view.view.editor.contents.peek()).toBe(before)
      expect(view.view.editor.redo()).toBe(true)
      expect(view.view.editor.contents.peek()).toContain('circle(')
    } finally {
      await view.dispose()
    }
  }
)

it.each(['streamed', 'local'] as const)(
  'keeps modeling commands available after a failed machine execution in %s presentation',
  async (presentation) => {
    const first = await fixture(presentation)
    await first.owner.dispose()
    const host = createMachineModelingHost(() => first.behavior, first.deps)
    try {
      await vi.waitFor(() => expect(host.owner.peek()).toBeDefined())
      const original = host.owner.peek()!
      const target = first.scene.selection.model.peek()
      original.model.dispatchEvent(
        new CustomEvent(KclManagerEvents.ExecutionDone, {
          detail: { successful: false, isInterrupted: false, hasErrors: true },
        })
      )
      expect(first.native.failed.peek()).toBe(true)
      expect(first.scene.selection.model.peek()).toBeNull()
      expect(host.owner.peek()).toBe(original)
      expect(original.actor.getSnapshot().status).toBe('active')
      original.commandSource.activate()
      first.commandEnv.commands.send({
        type: 'Find and select command',
        data: { name: 'Extrude', groupId: 'modeling' },
      })
      await vi.waitFor(() =>
        expect(
          first.commandEnv.commands.actor.getSnapshot().context.selectedCommand
            ?.machineActor
        ).toBe(original.actor)
      )
      first.commandEnv.commands.send({ type: 'Close' })
      original.model.dispatchEvent(
        new CustomEvent(KclManagerEvents.ExecutionDone, {
          detail: { successful: true, isInterrupted: false, hasErrors: false },
        })
      )
      expect(first.scene.selection.model.peek()).not.toBeNull()
      expect(first.scene.selection.model.peek()).not.toBe(target)
      expect(host.owner.peek()).toBe(original)
    } finally {
      await host.dispose()
      await first.dispose()
    }
  }
)

it.each([
  {
    path: '/main.kcl',
    title: 'Mounting bracket',
    expected: 'Mounting bracket.step',
  },
  { path: '/main.kcl', title: '   ', expected: 'project-folder.step' },
  {
    path: '/parts/main.kcl',
    title: 'Mounting bracket',
    expected: 'parts.step',
  },
  { path: '/bracket.kcl', title: 'Mounting bracket', expected: 'bracket.step' },
])(
  'exports $path as $expected using the existing machine naming rules',
  async ({ path, title, expected }) => {
    const view = await fixture('streamed', undefined, undefined, {}, path)
    await view.owner.dispose()
    const projects = createProjectSessionService({
      readFile: vi.fn(async () => new Uint8Array()),
      writeFile: vi.fn(async () => {}),
    })
    const opening = projects.openProject({
      contents: { name: 'project-folder', path: '/', children: [] },
      metadata: { title, readWriteAccess: true },
    })
    const metadata = createMachineProjectMetadata(opening)
    const result = await openMachineModelingOwner(
      view.behavior,
      view.scene,
      { ...view.deps, ...metadata },
      view.invalidated
    )
    assert(!(result instanceof Error))
    try {
      vi.mocked(browserSaveFile).mockClear()
      vi.spyOn(result.rust, 'export').mockResolvedValue([
        { name: 'engine-output.step', contents: new Uint8Array([1, 2, 3]) },
      ])
      result.actor.send({
        type: 'Export',
        data: { type: 'step', up: 'y', scale: 'mm' },
      })
      await vi.waitFor(() => expect(browserSaveFile).toHaveBeenCalled())
      expect(vi.mocked(browserSaveFile).mock.lastCall?.[1]).toBe(expected)
    } finally {
      await result.dispose()
      await view.dispose()
    }
  }
)
it('uses updated project metadata on the next export without replacing the machine', async () => {
  const view = await fixture()
  await view.owner.dispose()
  const projects = createProjectSessionService({
    readFile: vi.fn(async () => new Uint8Array()),
    writeFile: vi.fn(async () => {}),
  })
  const opening = projects.openProject({
    contents: { name: 'project-folder', path: '/', children: [] },
    metadata: { title: 'Original title', readWriteAccess: true },
  })
  const metadata = createMachineProjectMetadata(opening)
  const owner = await openMachineModelingOwner(
    view.behavior,
    view.scene,
    { ...view.deps, ...metadata },
    view.invalidated
  )
  assert(!(owner instanceof Error))
  try {
    vi.mocked(browserSaveFile).mockClear()
    vi.spyOn(owner.rust, 'export').mockResolvedValue([
      { name: 'engine-output.step', contents: new Uint8Array([1]) },
    ])
    projects.updateMetadata(opening, { title: 'Renamed project' })
    owner.actor.send({
      type: 'Export',
      data: { type: 'step', up: 'y', scale: 'mm' },
    })
    await vi.waitFor(() => expect(browserSaveFile).toHaveBeenCalled())
    expect(vi.mocked(browserSaveFile).mock.lastCall?.[1]).toBe(
      'Renamed project.step'
    )
    expect(owner.model.systemDeps.project.peek()?.title).toBe('Renamed project')
    owner.scene.machineInput.manager.started = true
    const execution = vi
      .spyOn(owner.rust, 'execute')
      .mockResolvedValue(view.native.state.peek())
    owner.model.updateCodeEditor('@settings(kclVersion = 3.0)\nanswer = 84', {
      shouldExecute: false,
      shouldWriteToDisk: false,
    })
    await owner.model.executeCode()
    expect(execution).toHaveBeenCalledOnce()
    expect(owner.model.lastSuccessfulCode).toContain('answer = 84')
    expect(owner.model.captureProjectThumbnail).toBeUndefined()
  } finally {
    await owner.dispose()
    await view.dispose()
  }
})

async function editExistingSketch(view: Awaited<ReturnType<typeof fixture>>) {
  const sketch = [...view.owner.model.artifactGraph.values()].find(
    (artifact) => artifact.type === 'sketchBlock'
  )
  assert(sketch)
  view.owner.actor.send({
    type: 'Edit sketch solve',
    data: { artifactId: sketch.id },
  })
  await vi.waitFor(() =>
    expect(view.owner.modelingSnapshot.peek().matches('sketchSolveMode')).toBe(
      true
    )
  )
  const child = view.owner.actor.getSnapshot().children.sketchSolveMachine
  assert(child)
  return child as ActorRefFrom<typeof sketchSolveMachine>
}
const refreshSketchCode = `@settings(kclVersion = 3.0)
answer = 42
profile = sketch(on = XY) {
  circle(center = [0, 0], start = [10, 0])
  circle(center = [30, 0], start = [40, 0])
}`
function replaceFromCodeView(
  view: Awaited<ReturnType<typeof fixture>>,
  code: string
) {
  view.view.editor.dispatch({
    changes: { from: 0, to: view.view.editor.state.doc.length, insert: code },
  })
  return view.native.execute({
    src: '/main.kcl',
    files: new Map([['/main.kcl', new TextEncoder().encode(code)]]),
  })
}
it.each(['streamed', 'local'] as const)(
  'keeps the sketch actor, equipped Circle, and valid selection after an external edit in %s',
  async (presentation) => {
    const view = await fixture(presentation, refreshSketchCode)
    try {
      const child = await editExistingSketch(view)
      const selected = child
        .getSnapshot()
        .context.sketchExecOutcome!.sceneGraphDelta.new_graph.objects.find(
          (object) => object.kind.type === 'Segment'
        )!
      view.owner.actor.send({
        type: 'equip tool',
        data: { tool: 'circleTool' },
      })
      child.send({
        type: 'update selected ids',
        data: { selectedIds: [selected.id], replaceExistingSelection: true },
      })
      const updated = refreshSketchCode.replace('answer = 42', 'answer = 84')
      await replaceFromCodeView(view, updated)
      expect(view.invalidated).not.toHaveBeenCalled()
      expect(view.owner.actor.getSnapshot().status).toBe('active')
      expect(view.owner.actor.getSnapshot().children.sketchSolveMachine).toBe(
        child
      )
      expect(
        view.owner.modelingSnapshot.peek().matches('sketchSolveMode')
      ).toBe(true)
      expect(child.getSnapshot().context.sketchSolveToolName).toBe('circleTool')
      expect(child.getSnapshot().context.selectedIds).toEqual([selected.id])
      expect(view.view.editor.contents.peek()).toBe(updated)
      expect(view.owner.refreshing.peek()).toBe(false)
    } finally {
      await view.dispose()
    }
  }
)
it('keeps the selected circle when Code changes a value inside its expression', async () => {
  const view = await fixture('local', refreshSketchCode)
  try {
    const child = await editExistingSketch(view)
    const circle = child
      .getSnapshot()
      .context.sketchExecOutcome!.sceneGraphDelta.new_graph.objects.find(
        (object) =>
          object.kind.type === 'Segment' &&
          object.kind.segment.type === 'Circle'
      )!
    child.send({
      type: 'update selected ids',
      data: { selectedIds: [circle.id], replaceExistingSelection: true },
    })
    const offset = refreshSketchCode.indexOf('10, 0')
    view.view.editor.dispatch({
      changes: { from: offset, to: offset + 2, insert: '20' },
    })
    const updated = view.view.editor.contents.peek()
    await view.native.execute({
      src: '/main.kcl',
      files: new Map([['/main.kcl', new TextEncoder().encode(updated)]]),
    })
    expect(child.getSnapshot().context.selectedIds).toEqual([circle.id])
    const objects =
      child.getSnapshot().context.sketchExecOutcome!.sceneGraphDelta.new_graph
        .objects
    const refreshed = objects[circle.id]
    assert(
      refreshed.kind.type === 'Segment' &&
        refreshed.kind.segment.type === 'Circle'
    )
    const point = objects[refreshed.kind.segment.start]
    assert(point.kind.type === 'Segment' && point.kind.segment.type === 'Point')
    expect(point.kind.segment.position.x.value).toBe(20)
  } finally {
    await view.dispose()
  }
})
it('drops removed sketch selections without leaving sketch mode', async () => {
  const view = await fixture('local', refreshSketchCode)
  try {
    const child = await editExistingSketch(view)
    const segments = child
      .getSnapshot()
      .context.sketchExecOutcome!.sceneGraphDelta.new_graph.objects.filter(
        (object) =>
          object.kind.type === 'Segment' &&
          object.kind.segment.type === 'Circle'
      )
    child.send({
      type: 'update selected ids',
      data: {
        selectedIds: segments.map((object) => object.id),
        replaceExistingSelection: true,
      },
    })
    await replaceFromCodeView(
      view,
      refreshSketchCode.replace(
        '  circle(center = [30, 0], start = [40, 0])\n',
        ''
      )
    )
    expect(view.owner.modelingSnapshot.peek().matches('sketchSolveMode')).toBe(
      true
    )
    expect(child.getSnapshot().context.selectedIds).toEqual([segments[0].id])
  } finally {
    await view.dispose()
  }
})
it('remaps a retained circle when deletion reuses its previous numeric ID for another circle', async () => {
  const view = await fixture('local', refreshSketchCode)
  try {
    const child = await editExistingSketch(view)
    const circles = child
      .getSnapshot()
      .context.sketchExecOutcome!.sceneGraphDelta.new_graph.objects.filter(
        (object) =>
          object.kind.type === 'Segment' &&
          object.kind.segment.type === 'Circle'
      )
    child.send({
      type: 'update selected ids',
      data: {
        selectedIds: circles.map((object) => object.id),
        replaceExistingSelection: true,
      },
    })
    await replaceFromCodeView(
      view,
      refreshSketchCode.replace(
        '  circle(center = [0, 0], start = [10, 0])\n',
        ''
      )
    )
    const remaining = child
      .getSnapshot()
      .context.sketchExecOutcome!.sceneGraphDelta.new_graph.objects.find(
        (object) =>
          object.kind.type === 'Segment' &&
          object.kind.segment.type === 'Circle'
      )!
    expect(child.getSnapshot().context.selectedIds).toEqual([remaining.id])
    expect(view.owner.modelingSnapshot.peek().matches('sketchSolveMode')).toBe(
      true
    )
  } finally {
    await view.dispose()
  }
})
it('exits sketch mode when an external edit removes the active sketch', async () => {
  const view = await fixture('local', refreshSketchCode)
  try {
    await editExistingSketch(view)
    await replaceFromCodeView(view, '@settings(kclVersion = 3.0)\nanswer = 84')
    await vi.waitFor(() =>
      expect(view.owner.modelingSnapshot.peek().matches('idle')).toBe(true)
    )
    expect(view.owner.actor.getSnapshot().status).toBe('active')
    expect(view.view.editor.contents.peek()).not.toContain('sketch(')
  } finally {
    await view.dispose()
  }
})

it('does not overwrite newer text when a sketch refresh finishes late', async () => {
  const view = await fixture('local', refreshSketchCode)
  const ready = Promise.withResolvers<undefined>()
  const finish = Promise.withResolvers<undefined>()
  let refresh: Promise<unknown> | undefined
  try {
    const child = await editExistingSketch(view)
    view.owner.actor.send({ type: 'equip tool', data: { tool: 'circleTool' } })
    const original = view.owner.rust.hackSetProgram.bind(view.owner.rust)
    vi.spyOn(view.owner.rust, 'hackSetProgram').mockImplementationOnce(
      async (...args) => {
        ready.resolve(undefined)
        await finish.promise
        return original(...args)
      }
    )
    refresh = replaceFromCodeView(view, refreshSketchCode.replace('42', '84'))
    await ready.promise
    const newest = refreshSketchCode.replace('42', '126')
    view.view.editor.dispatch({
      changes: {
        from: 0,
        to: view.view.editor.state.doc.length,
        insert: newest,
      },
    })
    view.owner.model.updateCodeEditor('obsolete tool cleanup', {
      shouldExecute: false,
      shouldWriteToDisk: false,
    })
    expect(view.view.editor.contents.peek()).toBe(newest)
    finish.resolve(undefined)
    await refresh
    await replaceFromCodeView(view, newest)
    expect(view.view.editor.contents.peek()).toBe(newest)
    expect(child.getSnapshot().context.sketchSolveToolName).toBe('circleTool')
    expect(view.owner.modelingSnapshot.peek().matches('sketchSolveMode')).toBe(
      true
    )
  } finally {
    finish.resolve(undefined)
    await refresh?.catch(() => {})
    await view.dispose()
  }
})
it.each(['incomplete syntax', 'failed execution'] as const)(
  'keeps sketch intent through %s and restores it after a valid edit',
  async (failure) => {
    const view = await fixture('local', refreshSketchCode)
    try {
      const child = await editExistingSketch(view)
      view.owner.actor.send({
        type: 'equip tool',
        data: { tool: 'circleTool' },
      })
      await expect(
        replaceFromCodeView(
          view,
          failure === 'incomplete syntax'
            ? refreshSketchCode + '\nanswer = ('
            : refreshSketchCode.replace('answer = 42', 'answer = missingValue')
        )
      ).rejects.toBeDefined()
      expect(
        view.owner.modelingSnapshot.peek().matches('sketchSolveMode')
      ).toBe(true)
      expect(view.owner.refreshing.peek()).toBe(true)
      await replaceFromCodeView(view, refreshSketchCode.replace('42', '84'))
      expect(child.getSnapshot().context.sketchSolveToolName).toBe('circleTool')
      expect(view.owner.refreshing.peek()).toBe(false)
    } finally {
      await view.dispose()
    }
  }
)
it('refreshes an imported value without replacing the active sketch actor', async () => {
  const code =
    '@settings(kclVersion = 3.0)\nimport circleSize from "parameters.kcl"\n' +
    refreshSketchCode
      .split('\n')
      .slice(1)
      .join('\n')
      .replace('start = [10, 0]', 'start = [circleSize, 0]')
  const view = await fixture('local', code, undefined, {
    '/parameters.kcl': '@settings(kclVersion = 3.0)\nexport circleSize = 10',
  })
  try {
    const child = await editExistingSketch(view)
    view.owner.actor.send({ type: 'equip tool', data: { tool: 'circleTool' } })
    await view.native.execute({
      src: '/main.kcl',
      files: new Map([
        ['/main.kcl', new TextEncoder().encode(code)],
        [
          '/parameters.kcl',
          new TextEncoder().encode(
            '@settings(kclVersion = 3.0)\nexport circleSize = 20'
          ),
        ],
      ]),
    })
    expect(view.owner.actor.getSnapshot().children.sketchSolveMachine).toBe(
      child
    )
    expect(child.getSnapshot().context.sketchSolveToolName).toBe('circleTool')
    expect(view.owner.refreshing.peek()).toBe(false)
    const objects =
      child.getSnapshot().context.sketchExecOutcome!.sceneGraphDelta.new_graph
        .objects
    const circle = objects.find(
      (object) =>
        object.kind.type === 'Segment' && object.kind.segment.type === 'Circle'
    )!
    assert(
      circle.kind.type === 'Segment' && circle.kind.segment.type === 'Circle'
    )
    const point = objects[circle.kind.segment.start]
    assert(point.kind.type === 'Segment' && point.kind.segment.type === 'Point')
    expect(point.kind.segment.position.x.value).toBe(20)
    expect(view.invalidated).not.toHaveBeenCalled()
  } finally {
    await view.dispose()
  }
})

it('cancels an unfinished Circle gesture before applying an external edit', async () => {
  const view = await fixture('local', refreshSketchCode)
  try {
    const child = await editExistingSketch(view)
    view.owner.actor.send({ type: 'equip tool', data: { tool: 'circleTool' } })
    const mouseEvent = new MouseEvent('click', { button: 0 })
    Object.defineProperty(mouseEvent, 'which', { value: 1 })
    await view.scene.sceneInfra.onClickCallback({
      wasmInstance: view.owner.modelingSnapshot.peek().context.wasmInstance,
      mouseEvent,
      intersectionPoint: {
        twoD: new Vector2(50, 10),
        threeD: new Vector3(50, 10, 0),
      },
      intersects: [],
    })
    await vi.waitFor(() =>
      expect(child.getSnapshot().context.childTool?.getSnapshot().value).toBe(
        'Showing radius preview'
      )
    )
    const updated = refreshSketchCode.replace('42', '84')
    await replaceFromCodeView(view, updated)
    expect(view.view.editor.contents.peek()).toBe(updated)
    expect(child.getSnapshot().context.sketchSolveToolName).toBe('circleTool')
    expect(child.getSnapshot().context.childTool?.getSnapshot().value).toBe(
      'ready for center click'
    )
  } finally {
    await view.dispose()
  }
})
it('retains sketch mode and tool when execution settings change', async () => {
  const view = await fixture('local', refreshSketchCode)
  try {
    const child = await editExistingSketch(view)
    view.owner.actor.send({ type: 'equip tool', data: { tool: 'circleTool' } })
    await view.native.execute(
      {
        src: '/main.kcl',
        files: new Map([
          ['/main.kcl', new TextEncoder().encode(refreshSketchCode)],
        ]),
      },
      { settings: { modeling: { highlight_edges: true } } }
    )
    expect(view.owner.actor.getSnapshot().children.sketchSolveMachine).toBe(
      child
    )
    expect(child.getSnapshot().context.sketchSolveToolName).toBe('circleTool')
    expect(view.invalidated).not.toHaveBeenCalled()
  } finally {
    await view.dispose()
  }
})

it('pauses sketch clicks but permits camera orbit while the shared source is unrendered', async () => {
  const view = await fixture('local', refreshSketchCode)
  const input = vi.fn()
  try {
    await editExistingSketch(view)
    view.view.editor.dispatch({
      changes: { from: 0, to: 0, insert: '// external edit\n' },
    })
    view.scene.element.addEventListener('mousedown', input)
    view.scene.element.dispatchEvent(
      new MouseEvent('mousedown', { button: 0, buttons: 1, bubbles: true })
    )
    expect(input).not.toHaveBeenCalled()
    view.scene.element.dispatchEvent(
      new MouseEvent('mousedown', { button: 2, buttons: 2, bubbles: true })
    )
    expect(input).toHaveBeenCalledOnce()
  } finally {
    view.scene.element.removeEventListener('mousedown', input)
    await view.dispose()
  }
})

it('retires the old machine before external re-execution and creates a new owner without touching a sibling view', async () => {
  const first = await fixture(),
    second = await fixture()
  await first.owner.dispose()
  const host = createMachineModelingHost(() => first.behavior, first.deps)
  try {
    await vi.waitFor(() => expect(host.owner.peek()).toBeDefined())
    const old = host.owner.peek()!
    const code = '@settings(kclVersion = 3.0)\nanswer = 84'
    first.view.editor.dispatch({
      changes: {
        from: 0,
        to: first.view.editor.state.doc.length,
        insert: code,
      },
    })
    await first.native.execute({
      src: '/main.kcl',
      files: new Map([['/main.kcl', new TextEncoder().encode(code)]]),
    })
    await vi.waitFor(() => {
      expect(host.owner.peek()).toBeDefined()
      expect(host.owner.peek()).not.toBe(old)
    })
    expect(old.actor.getSnapshot().status).toBe('stopped')
    expect(host.owner.peek()!.model.code).toBe(code)
    old.model.updateCodeEditor('late old edit')
    expect(first.view.editor.contents.peek()).toBe(code)
    expect(second.owner.actor.getSnapshot().status).toBe('active')
    expect(second.view.editor.contents.peek()).toContain('answer = 42')
  } finally {
    await host.dispose()
    await first.dispose()
    await second.dispose()
  }
})

it('renders the machine-backed Modeling view and cancels plane picking without looking up global owners', async () => {
  const view = await fixture()
  await view.owner.dispose()
  const host = createMachineModelingHost(() => view.behavior, view.deps)
  view.view.context.behavior = machineBehavior(host, view.behavior)
  try {
    await vi.waitFor(() => expect(host.owner.peek()).toBeDefined())
    vi.mocked(useApp).mockClear()
    vi.mocked(useSingletons).mockClear()
    render(<KclScene context={view.view.context} />)
    const toolbar = await screen.findByRole('toolbar', {
      name: 'Modeling tools',
    })
    const picking = view.scene.selection.beginPicking({ arguments: [] })
    if (picking instanceof Error) throw picking
    await act(async () => {
      view.scene.sceneInfra.modelingSend({ type: 'Enter sketch' })
    })
    expect(host.owner.peek()?.modelingSnapshot.peek().matches('idle')).toBe(
      true
    )
    picking.close()
    fireEvent.pointerDown(
      within(toolbar).getByRole('button', { name: /Start Sketch/i })
    )
    fireEvent.click(
      within(toolbar).getByRole('button', { name: /Start Sketch/i })
    )
    await screen.findByText('Select a plane or face to start sketching.')
    fireEvent.click(
      within(toolbar).getByRole('button', { name: /Cancel Sketch/i })
    )
    expect(
      within(toolbar).getByRole('button', { name: /Start Sketch/i })
    ).toBeInTheDocument()
    expect(useApp).not.toHaveBeenCalled()
    expect(useSingletons).not.toHaveBeenCalled()
  } finally {
    cleanupReact()
    await host.dispose()
    await view.dispose()
  }
})

it('refreshes existing sketch origin colors when the scene theme changes without executing again', async () => {
  const view = await fixture('local')
  try {
    view.scene.sceneInfra.theme = Themes.Light
    view.owner.actor.send({ type: 'Enter sketch' })
    view.owner.actor.send({
      type: 'Select sketch solve plane',
      data: view.owner.rust.defaultPlanes!.xy,
    })
    await vi.waitFor(() =>
      expect(
        view.owner.modelingSnapshot.peek().matches('sketchSolveMode')
      ).toBe(true)
    )
    const origin =
      view.owner.model.sceneEntitiesManager.sketchSolveGroup.getObjectByName(
        SKETCH_SOLVE_ORIGIN_SPRITE
      )
    if (!(origin instanceof Sprite))
      throw new Error('Expected sketch origin sprite')
    const darkViewportTexture = origin.material.map
    const execute = vi.spyOn(view.owner.model, 'executeCode')
    view.scene.sceneInfra.theme = Themes.Dark
    expect(origin.material.map).not.toBe(darkViewportTexture)
    expect(execute).not.toHaveBeenCalled()
    view.scene.sceneInfra.theme = Themes.Light
    expect(origin.material.map).toBe(darkViewportTexture)
    expect(view.owner.modelingSnapshot.peek().matches('sketchSolveMode')).toBe(
      true
    )
  } finally {
    await view.dispose()
  }
})

it('opens modeling dialogs from the toolbar, hotkey, and shared command catalogue', async () => {
  const view = await fixture('local')
  view.view.context.behavior = {
    presentation: signal(machinePresentation(view.owner, view.behavior)),
    error: signal(undefined),
  }
  try {
    render(<KclScene context={view.view.context} />)
    const toolbar = await screen.findByRole('toolbar', {
      name: 'Modeling tools',
    })
    fireEvent.pointerDown(
      within(toolbar).getByRole('button', { name: /^Extrude/ })
    )
    fireEvent.click(within(toolbar).getByRole('button', { name: /^Extrude/ }))
    await screen.findByRole('region', { name: 'Extrude' })
    const shared = view.commandEnv.commands.actor
    expect(shared.getSnapshot().context.selectedCommand?.machineActor).toBe(
      view.owner.actor
    )
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    await vi.waitFor(() =>
      expect(shared.getSnapshot().matches('Closed')).toBe(true)
    )
    act(() => view.scene.sceneInfra.renderer.domElement.focus())
    fireEvent.keyDown(view.scene.sceneInfra.renderer.domElement, {
      key: 'e',
      bubbles: true,
    })
    await screen.findByRole('region', { name: 'Extrude' })
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    await vi.waitFor(() =>
      expect(shared.getSnapshot().matches('Closed')).toBe(true)
    )
    expect(
      shared
        .getSnapshot()
        .context.commands.some(
          (command) => command.groupId === 'modeling' && command.name === 'Loft'
        )
    ).toBe(true)
    await act(async () =>
      view.commandEnv.commands.send({
        type: 'Find and select command',
        data: { name: 'Loft', groupId: 'modeling' },
      })
    )
    await screen.findByRole('region', { name: 'Loft' })
    expect(shared.getSnapshot().context.selectedCommand?.machineActor).toBe(
      view.owner.actor
    )
  } finally {
    cleanupReact()
    await view.dispose()
  }
})

it('honors shortcut recording, remapped chords, and viewport availability through the global keymap', async () => {
  const view = await fixture('local')
  view.view.context.behavior = {
    presentation: signal(machinePresentation(view.owner, view.behavior)),
    error: signal(undefined),
  }
  const outside = document.createElement('button')
  document.body.append(outside)
  try {
    render(<KclScene context={view.view.context} />)
    await screen.findByRole('toolbar', { name: 'Modeling tools' })
    const canvas = view.scene.sceneInfra.renderer.domElement
    const shared = view.commandEnv.commands.actor
    const keymap = view.commandEnv.keymap
    act(() => canvas.focus())
    const resume = keymap.suspendListening()
    fireEvent.keyDown(canvas, { key: 'e', bubbles: true })
    expect(shared.getSnapshot().matches('Closed')).toBe(true)
    resume()
    await act(async () =>
      keymap.savePersistedKeymap({
        version: KEYMAP_SCHEMA_VERSION,
        bindings: [
          {
            command: 'modeling:Extrude',
            keystrokes: ['g', 'e'],
            when: ['mode-modeling'],
          },
        ],
      })
    )
    fireEvent.keyDown(canvas, { key: 'e', bubbles: true })
    expect(shared.getSnapshot().matches('Closed')).toBe(true)
    fireEvent.keyDown(canvas, { key: 'g', bubbles: true })
    expect(keymap.partialMatch.peek()).toBe(true)
    expect(shared.getSnapshot().matches('Closed')).toBe(true)
    fireEvent.keyDown(canvas, { key: 'e', bubbles: true })
    await screen.findByRole('region', { name: 'Extrude' })
    expect(shared.getSnapshot().context.selectedCommand?.machineActor).toBe(
      view.owner.actor
    )
    expect(keymap.partialMatch.peek()).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    await vi.waitFor(() =>
      expect(shared.getSnapshot().matches('Closed')).toBe(true)
    )
    act(() => canvas.focus())
    act(() => outside.focus())
    fireEvent.keyDown(outside, { key: 'g', bubbles: true })
    fireEvent.keyDown(outside, { key: 'e', bubbles: true })
    expect(shared.getSnapshot().matches('Closed')).toBe(true)
    expect(keymap.partialMatch.peek()).toBe(false)
  } finally {
    outside.remove()
    cleanupReact()
    await view.dispose()
  }
})

it.each(['streamed', 'local'] as const)(
  'adds and toggles dialog picks with Shift, then replaces after release in %s',
  async (presentation) => {
    const view = await fixture(
      presentation,
      `@settings(kclVersion = 3.0)
profile = sketch(on = XY) {
  circle(center = [0, 0], start = [10, 0])
  circle(center = [30, 0], start = [40, 0])
}`
    )
    view.view.context.behavior = {
      presentation: signal(machinePresentation(view.owner, view.behavior)),
      error: signal(undefined),
    }
    try {
      const segments = [...view.owner.model.artifactGraph.values()].filter(
        (artifact) => artifact.type === 'segment'
      )
      expect(segments).toHaveLength(2)
      render(<KclScene context={view.view.context} />)
      const toolbar = await screen.findByRole('toolbar', {
        name: 'Modeling tools',
      })
      await act(async () => {
        fireEvent.pointerDown(
          within(toolbar).getByRole('button', { name: /^Extrude/ })
        )
        fireEvent.click(
          within(toolbar).getByRole('button', { name: /^Extrude/ })
        )
      })
      const profiles = await screen.findByRole('group', {
        name: 'Profiles selections',
      })
      const pick = async (index: number) => {
        const segment = segments[index]
        await act(async () => {
          for (const callback of Object.values(
            view.scene.machineInput.manager.subscriptions
              .query_entity_type_with_point
          )) {
            callback({
              type: 'query_entity_type_with_point',
              data: {
                reference: {
                  type: 'segment',
                  segment_id: segment.id,
                  path_id: segment.pathId,
                },
              },
            })
          }
        })
      }
      await pick(0)
      await vi.waitFor(() =>
        expect(
          view.owner.modelingSnapshot.peek().context.selectionRanges
            .graphSelections
        ).toHaveLength(1)
      )
      fireEvent.keyDown(window, { key: 'Shift', shiftKey: true })
      await pick(1)
      await vi.waitFor(() =>
        expect(
          view.owner.modelingSnapshot.peek().context.selectionRanges
            .graphSelections
        ).toHaveLength(2)
      )
      expect(
        within(profiles).getAllByRole('button', { name: /Remove/ })
      ).toHaveLength(2)
      await pick(0)
      await vi.waitFor(() =>
        expect(
          view.owner.modelingSnapshot.peek().context.selectionRanges
            .graphSelections
        ).toHaveLength(1)
      )
      fireEvent.keyUp(window, { key: 'Shift' })
      await pick(0)
      await vi.waitFor(() =>
        expect(
          view.owner.modelingSnapshot
            .peek()
            .context.selectionRanges.graphSelections.map(
              (selection) => selection.entityRef
            )
        ).toEqual([
          {
            type: 'segment',
            segment_id: segments[0].id,
            path_id: segments[0].pathId,
          },
        ])
      )
      expect(
        within(profiles).getAllByRole('button', { name: /Remove/ })
      ).toHaveLength(1)
    } finally {
      fireEvent.keyUp(window, { key: 'Shift' })
      cleanupReact()
      await view.dispose()
    }
  }
)

it('routes commands to the focused view and preserves an open palette or dialog target', async () => {
  const first = await fixture()
  const second = await fixture('local', undefined, first.commandEnv)
  first.view.context.behavior = {
    presentation: signal(machinePresentation(first.owner, first.behavior)),
    error: signal(undefined),
  }
  second.view.context.behavior = {
    presentation: signal(machinePresentation(second.owner, second.behavior)),
    error: signal(undefined),
  }
  const paletteInput = document.createElement('input')
  document.body.append(paletteInput)
  try {
    render(
      <>
        <KclScene context={first.view.context} />
        <KclScene context={second.view.context} />
      </>
    )
    await vi.waitFor(() =>
      expect(
        screen.getAllByRole('toolbar', { name: 'Modeling tools' })
      ).toHaveLength(2)
    )
    const firstCanvas = first.scene.sceneInfra.renderer.domElement
    const secondCanvas = second.scene.sceneInfra.renderer.domElement
    const shared = first.owner.commands.actor
    act(() => firstCanvas.focus())
    fireEvent.keyDown(firstCanvas, { key: 'e', bubbles: true })
    await screen.findByRole('region', { name: 'Extrude' })
    expect(shared.getSnapshot().context.selectedCommand?.machineActor).toBe(
      first.owner.actor
    )
    act(() => secondCanvas.focus())
    expect(shared.getSnapshot().context.selectedCommand?.machineActor).toBe(
      first.owner.actor
    )
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    await vi.waitFor(() =>
      expect(shared.getSnapshot().matches('Closed')).toBe(true)
    )
    act(() => secondCanvas.focus())
    fireEvent.keyDown(secondCanvas, { key: 'e', bubbles: true })
    await screen.findByRole('region', { name: 'Extrude' })
    expect(shared.getSnapshot().context.selectedCommand?.machineActor).toBe(
      second.owner.actor
    )
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    await vi.waitFor(() =>
      expect(shared.getSnapshot().matches('Closed')).toBe(true)
    )
    act(() => firstCanvas.focus())
    act(() => first.owner.commands.send({ type: 'Open' }))
    act(() => paletteInput.focus())
    await act(async () =>
      first.owner.commands.send({
        type: 'Find and select command',
        data: { name: 'Loft', groupId: 'modeling' },
      })
    )
    await screen.findByRole('region', { name: 'Loft' })
    expect(shared.getSnapshot().context.selectedCommand?.machineActor).toBe(
      first.owner.actor
    )
    await act(async () => second.owner.dispose())
    expect(shared.getSnapshot().context.selectedCommand?.machineActor).toBe(
      first.owner.actor
    )
    expect(shared.getSnapshot().matches('Closed')).toBe(false)
    await act(async () => first.owner.dispose())
    expect(shared.getSnapshot().matches('Closed')).toBe(true)
    expect(shared.getSnapshot().status).toBe('active')
  } finally {
    paletteInput.remove()
    cleanupReact()
    await second.dispose()
    await first.dispose()
  }
})

it.each(['streamed', 'local'] as const)(
  'double-clicks existing sketch geometry through the machine canvas in %s',
  async (presentation) => {
    const view = await fixture(
      presentation,
      `@settings(kclVersion = 3.0)
profile = sketch(on = XY) {
  circle(center = [0, 0], start = [10, 0])
}`
    )
    try {
      const segment = [...view.owner.model.artifactGraph.values()].find(
        (artifact) => artifact.type === 'segment'
      )
      expect(segment?.type).toBe('segment')
      if (!segment || segment.type !== 'segment')
        throw new Error('Expected native sketch segment')
      const send = vi.spyOn(view.scene.machineInput.manager, 'sendSceneCommand')
      const ordinaryCommand = send.getMockImplementation()!
      const picked = {
        success: true,
        resp: {
          type: 'modeling',
          data: {
            modeling_response: {
              type: 'query_entity_type_with_point',
              data: {
                reference: {
                  type: 'segment',
                  segment_id: segment.id,
                  path_id: segment.pathId,
                },
              },
            },
          },
        },
      } as WebSocketResponse
      send.mockImplementation((request) =>
        request.type === 'modeling_cmd_req' &&
        request.cmd.type === 'query_entity_type_with_point'
          ? Promise.resolve(picked)
          : ordinaryCommand(request)
      )
      vi.spyOn(
        view.scene.sceneInfra.renderer.domElement,
        'getBoundingClientRect'
      ).mockReturnValue(new DOMRect(0, 0, 640, 360))
      const mouseEvent = new MouseEvent('mouseup', {
        button: 0,
        detail: 2,
        clientX: 100,
        clientY: 100,
      })
      Object.defineProperty(mouseEvent, 'which', { value: 1 })
      await view.scene.sceneInfra.onClickCallback({
        mouseEvent,
        wasmInstance: view.owner.modelingSnapshot.peek().context.wasmInstance,
        intersects: [],
      })
      await vi.waitFor(() =>
        expect(
          view.owner.modelingSnapshot.peek().matches('sketchSolveMode')
        ).toBe(true)
      )
    } finally {
      await view.dispose()
    }
  }
)

it.each(['streamed', 'local'] as const)(
  'replaces retired sketch graphics before orienting a new sketch plane in %s',
  async (presentation) => {
    const view = await fixture(presentation)
    let replacement: typeof view.owner | undefined
    try {
      view.owner.actor.send({ type: 'Enter sketch' })
      view.owner.actor.send({
        type: 'Select sketch solve plane',
        data: view.owner.rust.defaultPlanes!.xy,
      })
      await vi.waitFor(() =>
        expect(
          view.owner.modelingSnapshot.peek().matches('sketchSolveMode')
        ).toBe(true)
      )
      const oldEntities = view.owner.model.sceneEntitiesManager
      const oldCamera = vi.spyOn(oldEntities, 'onCamChange')
      view.owner.actor.send({ type: 'Exit sketch' })
      await vi.waitFor(() =>
        expect(view.owner.modelingSnapshot.peek().matches('idle')).toBe(true)
      )
      await view.owner.dispose()
      expect(
        view.scene.sceneInfra.scene.getObjectByName(SKETCH_SOLVE_GROUP)
      ).toBeUndefined()
      expect(
        view.scene.sceneInfra.scene.getObjectByName(RAYCASTABLE_PLANE)
      ).toBeUndefined()
      const code = view.view.editor.contents.peek()
      await view.native.execute({
        src: '/main.kcl',
        files: new Map([['/main.kcl', new TextEncoder().encode(code)]]),
      })
      const next = await openMachineModelingOwner(
        view.behavior,
        view.scene,
        view.deps,
        view.invalidated
      )
      if (next instanceof Error) throw next
      replacement = next
      next.actor.send({ type: 'Enter sketch' })
      next.actor.send({
        type: 'Select sketch solve plane',
        data: next.rust.defaultPlanes!.yz,
      })
      await vi.waitFor(() =>
        expect(next.modelingSnapshot.peek().matches('sketchSolveMode')).toBe(
          true
        )
      )
      const rendered =
        view.scene.sceneInfra.scene.getObjectByName(SKETCH_SOLVE_GROUP)
      expect(rendered).toBe(next.model.sceneEntitiesManager.sketchSolveGroup)
      expect(rendered!.children.length).toBeGreaterThan(0)
      const normal = new Vector3(0, 0, 1).applyQuaternion(rendered!.quaternion)
      expect(Math.abs(normal.x)).toBeCloseTo(1)
      expect(normal.y).toBeCloseTo(0)
      expect(normal.z).toBeCloseTo(0)
      oldCamera.mockClear()
      view.scene.sceneInfra.camControls.cameraChange.dispatch()
      view.scene.sceneInfra.baseUnitChange.dispatch()
      expect(oldCamera).not.toHaveBeenCalled()
    } finally {
      await replacement?.dispose()
      await view.dispose()
    }
  }
)

it('does not deliver a delayed double-click to a replacement machine owner', async () => {
  const view = await fixture(
    'streamed',
    `@settings(kclVersion = 3.0)
profile = sketch(on = XY) {
  circle(center = [0, 0], start = [10, 0])
}`
  )
  let replacement: typeof view.owner | undefined
  const response = Promise.withResolvers<WebSocketResponse>()
  try {
    const segment = [...view.owner.model.artifactGraph.values()].find(
      (artifact) => artifact.type === 'segment'
    )
    if (!segment || segment.type !== 'segment')
      throw new Error('Expected native sketch segment')
    const send = vi.spyOn(view.scene.machineInput.manager, 'sendSceneCommand')
    const ordinary = send.getMockImplementation()!
    const queried = vi.fn()
    send.mockImplementation((request) => {
      if (
        request.type === 'modeling_cmd_req' &&
        request.cmd.type === 'query_entity_type_with_point'
      ) {
        queried()
        return response.promise
      }
      return ordinary(request)
    })
    vi.spyOn(
      view.scene.sceneInfra.renderer.domElement,
      'getBoundingClientRect'
    ).mockReturnValue(new DOMRect(0, 0, 640, 360))
    const mouseEvent = new MouseEvent('mouseup', { button: 0, detail: 2 })
    Object.defineProperty(mouseEvent, 'which', { value: 1 })
    const activation = view.scene.sceneInfra.onClickCallback({
      mouseEvent,
      wasmInstance: view.owner.modelingSnapshot.peek().context.wasmInstance,
      intersects: [],
    })
    await vi.waitFor(() => expect(queried).toHaveBeenCalledOnce())
    await view.owner.dispose()
    const next = await openMachineModelingOwner(
      view.behavior,
      view.scene,
      view.deps,
      view.invalidated
    )
    if (next instanceof Error) throw next
    replacement = next
    response.resolve({
      success: true,
      resp: {
        type: 'modeling',
        data: {
          modeling_response: {
            type: 'query_entity_type_with_point',
            data: {
              reference: {
                type: 'segment',
                segment_id: segment.id,
                path_id: segment.pathId,
              },
            },
          },
        },
      },
    })
    await activation
    expect(next.modelingSnapshot.peek().matches('idle')).toBe(true)
    expect(next.sketchSnapshot.peek()).toBeUndefined()
  } finally {
    response.resolve({ success: false, errors: [] })
    await replacement?.dispose()
    await view.dispose()
  }
})

it('releases a legacy sketch owner before another native editing owner is acquired', async () => {
  // This explicitly exercises the pre-sketch-block machine path.
  const view = await fixture(
    'streamed',
    '@settings(kclVersion = 1.0)\nanswer = 42'
  )
  try {
    view.owner.actor.send({ type: 'Enter sketch' })
    await vi.waitFor(() =>
      expect(view.owner.modelingSnapshot.peek().matches('Sketch no face')).toBe(
        true
      )
    )
    const planes = view.owner.rust.defaultPlanes
    if (!planes) throw new Error('Default planes were not adopted')
    view.owner.actor.send({
      type: 'Select sketch plane',
      data: {
        type: 'defaultPlane',
        plane: 'XY',
        planeId: planes.xy,
        zAxis: [0, 0, 1],
        yAxis: [0, 1, 0],
      },
    })
    await vi.waitFor(() =>
      expect(view.owner.modelingSnapshot.peek().matches('Sketch')).toBe(true)
    )
    let closed = false
    const closing = view.owner.dispose().then(() => {
      closed = true
    })
    await vi.waitFor(() => expect(closed).toBe(true), { timeout: 2000 })
    await closing
    const next = view.native.borrowModel(async () => {})
    if (next instanceof Error) throw next
    next.release()
  } finally {
    view.owner.actor.stop()
    await view.dispose()
  }
})

it('uses the shared Render action and follows its remapped or unbound shortcut in the toolbar', async () => {
  const view = await fixture()
  const renderModel = vi.spyOn(view.view.context, 'render').mockResolvedValue()
  const legacyExecute = vi
    .spyOn(view.owner.model, 'executeCode')
    .mockResolvedValue()
  // This existing disabled state exposes the toolbar's Execute control.
  view.view.editor.readOnly.value = true
  const keymap = view.commandEnv.keymap
  await keymap.addUserBinding({
    command: KCL_RENDER_COMMAND,
    when: [KCL_RENDER_SCOPE],
    keystrokes: ['q'],
  })
  try {
    await act(async () => {
      render(
        <Suspense fallback={<p>Loading modeling view</p>}>
          <MachineModelingView owner={view.owner} context={view.behavior} />
        </Suspense>
      )
    })
    const execute = await screen.findByRole('button', { name: /Execute Q$/ })
    fireEvent.click(execute)
    expect(renderModel).toHaveBeenCalledOnce()
    expect(legacyExecute).not.toHaveBeenCalled()
    await act(async () =>
      keymap.addUserBinding({
        command: KCL_RENDER_COMMAND,
        when: [KCL_RENDER_SCOPE],
        keystrokes: ['w'],
      })
    )
    expect(execute).toHaveAccessibleName(/Execute W$/)
    const binding = findKeymapItemForCommand(
      keymap.keymap.value,
      KCL_RENDER_COMMAND,
      [KCL_RENDER_SCOPE]
    )
    assert(binding, 'Expected the remapped Render binding')
    await act(async () => keymap.unbind(binding))
    expect(execute).toHaveAccessibleName(/Execute$/)
    expect(execute.querySelector('kbd')).toBeNull()
  } finally {
    cleanupReact()
    renderModel.mockRestore()
    legacyExecute.mockRestore()
    await view.dispose()
  }
})

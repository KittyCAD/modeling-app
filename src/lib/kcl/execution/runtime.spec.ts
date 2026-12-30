import { readFile } from 'node:fs/promises'
import { signal } from '@preact/signals-core'
import { createModelingResults } from '@src/lib/kcl/execution/results'
import { encode } from '@msgpack/msgpack'
import type { EngineCommand } from '@src/lang/std/artifactGraph'
import { loadAndInitialiseWasmInstance } from '@src/lang/wasmUtilsNode'
import { requireSuccess } from '@src/lib/editors/testViews'
import type { Connection } from '@src/lib/engineConnection/connection'
import { ConnectionManager } from '@src/lib/engineConnection/connectionManager'
import { moduleFsViaModuleImport, StorageName } from '@src/lib/fs-zds'
import { executionDiagnostics } from '@src/lib/kcl/execution/diagnostics'
import {
  createKclRuntime,
  evaluateVariables,
  type KclRuntime,
  snapshotHasModelGeometry,
} from '@src/lib/kcl/execution/runtime'
import { SceneExecutionEvents } from '@src/lib/kcl/scene/execution'
import { createTestKclExecutionSettings } from '@src/lib/kcl/scene/executionSettingsTestUtils'
import {
  createLocalExecutions,
  localView,
} from '@src/lib/kcl/scene/localExecution'
import { createTestSettings } from '@src/lib/kcl/testFixtures'
import { createSettings } from '@src/lib/settings/initialSettings'
import { stepSnapshot } from '@src/lib/step/snapshot'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import * as wasmRuntime from '@src/lib/wasmRuntime'
import { afterEach, beforeAll, expect, it, vi } from 'vitest'

let wasm: ModuleType
const runtimes: KclRuntime[] = []
beforeAll(async () => {
  await moduleFsViaModuleImport({ type: StorageName.NodeFS, options: {} })
  wasm = await loadAndInitialiseWasmInstance(
    'rust/kcl-wasm-lib/pkg/kcl_wasm_lib_bg.wasm'
  )
})
afterEach(async () => {
  await Promise.all(runtimes.splice(0).map((runtime) => runtime.dispose()))
  vi.restoreAllMocks()
})
function snapshot(code: string, imports: Record<string, string> = {}) {
  return {
    src: '/model/main.kcl',
    files: new Map(
      Object.entries({ '/model/main.kcl': code, ...imports }).map(
        ([path, value]) => [path, new TextEncoder().encode(value)]
      )
    ),
  }
}
async function runtime(
  instance = wasm,
  settings = createSettings(),
  requests: EngineCommand[] = [],
  hooks: Partial<
    Pick<
      Parameters<typeof createKclRuntime>[1],
      | 'geometryOnly'
      | 'getObjectsHidden'
      | 'setObjectsHidden'
      | 'tearDown'
      | 'fireModelingCommandFromWasm'
      | 'trackExecution'
      | 'rejectAllModelingCommands'
      | 'waitForAllModelingCommands'
      | 'sendModelingCommandFromWasm'
    >
  > & { connection?: { id: string } } = {}
) {
  const engine = {
    get engineSessionId() {
      return hooks.connection?.id
    },
    geometryOnly: false,
    getObjectsHidden: vi.fn<ConnectionManager['getObjectsHidden']>(),
    setObjectsHidden: async () => undefined,
    tearDown: vi.fn(),
    startNewSession: vi.fn(async () => {}),
    executionIsStale: false,
    rejectAllModelingCommands: vi.fn(),
    trackExecution: () => () => {},
    waitForAllModelingCommands: async () => [],
    fireModelingCommandFromWasm: () => undefined,
    sendModelingCommandFromWasm: vi.fn(
      async (id: string, _range: string, command: string) => {
        const request = JSON.parse(command)
        requests.push(request)
        if (request.type === 'modeling_cmd_batch_req')
          return encode({
            success: true,
            request_id: id,
            resp: {
              type: 'modeling_batch',
              data: {
                responses: Object.fromEntries(
                  request.requests.map((item: { cmd_id: string }) => [
                    item.cmd_id,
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
      }
    ),
    ...hooks,
  }
  const nativeSettings = createTestKclExecutionSettings(() => settings)
  const model = await createKclRuntime(Promise.resolve(instance), engine, () =>
    nativeSettings.configuration.peek()
  )
  runtimes.push(model)
  return model
}
it('uploads only the entry and imports by default, then caches local fallback for an unsupported peer', async () => {
  const settings = createSettings()
  const requests: EngineCommand[] = []
  const model = await runtime(wasm, settings, requests, { geometryOnly: true })
  const code =
    '@settings(kclVersion = 3.0)\nimport width from "size.kcl"\nanswer = width'
  const project = snapshot(code, {
    '/model/size.kcl': '@settings(kclVersion = 3.0)\nexport width = 42',
    '/model/unused.kcl': 'private = 1',
  })
  // This test peer only speaks modeling commands.
  const result = await model.execute(project)
  expect(result.variables.answer).toMatchObject({ value: 42 })
  expect(requests[0]).toMatchObject({
    type: 'exec_kcl_project',
    project: {
      entrypoint: 'main.kcl',
      files: [
        { path: 'main.kcl', contents: [...new TextEncoder().encode(code)] },
        { path: 'size.kcl' },
      ],
    },
  })
  requests.length = 0
  const updated = await model.execute(
    snapshot(code + ' + 1', {
      '/model/size.kcl': '@settings(kclVersion = 3.0)\nexport width = 42',
    })
  )
  expect(updated.variables.answer).toMatchObject({ value: 43 })
  expect(requests).not.toContainEqual(
    expect.objectContaining({ type: 'exec_kcl_project' })
  )
})

it('does not retry a disconnected project upload as modeling commands', async () => {
  const commands: string[] = []
  const model = await runtime(wasm, createSettings(), [], {
    geometryOnly: true,
    sendModelingCommandFromWasm: async (_id, _range, command) => {
      commands.push(JSON.parse(command).type)
      throw new DOMException('Disconnected', 'AbortError')
    },
  })
  await expect(
    model.execute(snapshot('@settings(kclVersion = 3.0)\nanswer = 42'))
  ).rejects.toMatchObject({ kind: 'execution_interrupted' })
  expect(commands).toEqual(['exec_kcl_project'])
})

it('routes planeOf to normal execution before uploading a project', async () => {
  const requests: EngineCommand[] = []
  const model = await runtime(wasm, createSettings(), requests, {
    geometryOnly: true,
  })
  const project = snapshot(`@settings(kclVersion = 3.0)
s = sketch(on = XY) {
  c = circle(start = [3mm, 0mm], center = [0mm, 0mm])
}
body = extrude(region(point = s.c.center, sketch = s), length = 5mm)
p = planeOf(body, face = END)
`)
  // The recording peer cannot answer geometry queries. Only check routing.
  await model.execute(project).catch(() => undefined)
  expect(requests[0]).toMatchObject({
    type: 'modeling_cmd_req',
    cmd: { type: 'begin_execution' },
  })
  expect(requests).not.toContainEqual(
    expect.objectContaining({ type: 'exec_kcl_project' })
  )
})

it.each([
  { geometryOnly: false, enabled: true },
  { geometryOnly: true, enabled: false },
])(
  'keeps execution local for streaming or opt-out ($geometryOnly, $enabled)',
  async ({ geometryOnly, enabled }) => {
    const settings = createSettings()
    settings.modeling.executeKclOnEngine.user = enabled
    const requests: EngineCommand[] = []
    const model = await runtime(wasm, settings, requests, { geometryOnly })
    const result = await model.execute(
      snapshot('@settings(kclVersion = 3.0)\nanswer = 42')
    )
    expect(result.variables.answer).toMatchObject({ value: 42 })
    expect(requests).not.toContainEqual(
      expect.objectContaining({ type: 'exec_kcl_project' })
    )
  }
)

it('executes current KCL and resolves imports from the captured project bytes', async () => {
  const model = await runtime()
  const result = await model.execute(
    snapshot(
      '@settings(kclVersion = 3.0)\nimport width from "dimensions.kcl"\nanswer = width * 2',
      {
        '/model/dimensions.kcl':
          '@settings(kclVersion = 3.0)\nexport width = 21',
      }
    )
  )
  expect(result.variables.answer).toMatchObject({ type: 'Number', value: 42 })
  expect(model.state.peek()).toBe(result)
  expect(model.failed.peek()).toBe(false)
  const updated = await model.execute(
    snapshot(
      '@settings(kclVersion = 3.0)\nimport width from "dimensions.kcl"\nanswer = width * 2',
      {
        '/model/dimensions.kcl':
          '@settings(kclVersion = 3.0)\nexport width = 22',
      }
    )
  )
  expect(updated.variables.answer).toMatchObject({ value: 44 })
})
it('reports a missing import without the project root or JavaScript stack', async () => {
  const model = await runtime()
  const source = snapshot(
    '@settings(kclVersion = 3.0)\nimport "bolt-12.kcl" as bolt'
  )
  const msg = 'KCL import not found: bolt-12.kcl'
  await expect(model.execute(source)).rejects.toMatchObject({ msg })
  expect(model.logs.peek()).toEqual([msg])

  const settings = createTestKclExecutionSettings(() => createSettings())
  const result = await evaluateVariables(
    source,
    Promise.resolve(wasm),
    settings.configuration.peek(),
    new AbortController().signal
  )
  expect(result).toMatchObject({ msg })
})

it.each([
  { enabled: true, onExit: true },
  { enabled: true, onExit: false },
  { enabled: false, onExit: false },
  { enabled: false, onExit: true },
])(
  'sends edited source only when Engine execution stays enabled through sketch exit ($enabled → $onExit)',
  async ({ enabled, onExit }) => {
    const settings = createSettings()
    settings.modeling.executeKclOnEngine.user = enabled
    const sources: (string | null | undefined)[] = []
    const create = wasmRuntime.createNativeContext
    vi.spyOn(wasmRuntime, 'createNativeContext').mockImplementationOnce(
      (...args) => {
        const context = create(...args)
        const execute = context.execute.bind(context)
        vi.spyOn(context, 'execute').mockImplementation((...args) => {
          sources.push(args[3])
          return execute(...args)
        })
        return context
      }
    )
    const model = await runtime(wasm, settings, [], { geometryOnly: true })
    const initial = '@settings(kclVersion = 3.0)\nanswer = 42'
    const edited = initial.replace('42', '84')
    await model.execute(snapshot(initial))
    const lease = model.borrowModel(vi.fn(async () => {}))
    if (lease instanceof Error) throw lease
    settings.modeling.executeKclOnEngine.user = onExit
    lease.source(edited)
    expect(sources).toEqual([enabled ? initial : undefined])
    await lease.rebuild(() => true)
    lease.release()
    expect(sources).toEqual([
      enabled ? initial : undefined,
      enabled && onExit ? edited : undefined,
    ])
    expect(model.executedSource.peek()).toBe(edited)
  }
)

it('rebuilds edited geometry on exit and rejects publication from a retired sketch', async () => {
  const model = await runtime()
  const code = '@settings(kclVersion = 3.0)\nanswer = 42'
  await model.execute(snapshot(code))
  const invalidate = vi.fn(async () => {})
  const lease = model.borrowModel(invalidate)
  if (lease instanceof Error) throw lease
  lease.source(code.replace('42', '84'))
  expect(model.executedSource.peek()).toBe(code)
  const updated = await lease.rebuild(() => true)
  expect(updated?.variables.answer).toMatchObject({ value: 84 })
  expect(model.state.peek()).toBe(updated)
  expect(invalidate).not.toHaveBeenCalled()
  lease.source(code)
  const pending = lease.rebuild(() => true)
  lease.release()
  expect(await pending).toBeUndefined()
  expect(model.executedSource.peek()).toBe(code.replace('42', '84'))
  expect(model.state.peek()).toBe(updated)
})

it('reports modeling replies during native execution', async () => {
  const requests: EngineCommand[] = []
  const model = await runtime(wasm, createSettings(), requests)
  const progress = vi.fn()
  model.events.addEventListener(SceneExecutionEvents.ModelingResponse, progress)
  await model.execute(snapshot('@settings(kclVersion = 3.0)\nx = 1'))
  expect(requests.length).toBeGreaterThan(0)
  expect(progress).toHaveBeenCalledTimes(requests.length)
})

it('advances the execution revision before reporting a borrowed model’s completion', async () => {
  const model = await runtime()
  const lease = model.borrowModel(async () => {})
  if (lease instanceof Error) throw lease
  const before = model.executionRevision.peek()
  const done = vi.fn(() => ({
    revision: model.executionRevision.peek(),
    executing: model.executing.peek(),
  }))
  model.events.addEventListener(SceneExecutionEvents.ExecutionDone, done)
  try {
    lease.completed({
      successful: false,
      hasErrors: true,
      isInterrupted: false,
    })
    expect(done.mock.results.map(({ value }) => value)).toEqual([
      {
        revision: before + 1,
        executing: false,
      },
    ])
  } finally {
    lease.release()
  }
})

it('reports warnings from a successful execution and clears them after a clean run', async () => {
  const model = await runtime()
  const answer = await model.execute(
    snapshot('@settings(kclVersion = 3.0)\nanswer = PI * 2')
  )

  expect(answer.variables.answer).toMatchObject({
    type: 'Number',
    value: 2 * Math.PI,
  })
  expect(model.failed.peek()).toBe(false)
  expect(model.logs.peek()).toEqual([expect.stringMatching(/unit/i)])

  await model.execute(snapshot('@settings(kclVersion = 3.0)\nanswer = 42'))
  expect(model.logs.peek()).toEqual([])
})

it('keeps models independent and recovers after invalid source', async () => {
  const first = await runtime()
  const second = await runtime()
  await first.execute(snapshot('@settings(kclVersion = 3.0)\nanswer = 1'))
  await second.execute(snapshot('@settings(kclVersion = 3.0)\nanswer = 2'))
  expect(first.state.peek().variables.answer).toMatchObject({ value: 1 })
  expect(second.state.peek().variables.answer).toMatchObject({ value: 2 })
  const done = vi.fn()
  first.events.addEventListener(SceneExecutionEvents.ExecutionDone, done)
  await expect(first.execute(snapshot('answer = ('))).rejects.toBeInstanceOf(
    Error
  )
  expect(first.failed.peek()).toBe(true)
  expect(first.logs.peek()).toEqual([
    expect.stringMatching(/Unexpected end of file/),
  ])
  expect(first.executing.peek()).toBe(false)
  expect(done.mock.calls[0][0].detail).toMatchObject({
    successful: false,
    hasErrors: true,
  })
  await first.execute(snapshot('@settings(kclVersion = 3.0)\nanswer = 3'))
  expect(first.state.peek().variables.answer).toMatchObject({ value: 3 })
  expect(first.failed.peek()).toBe(false)
  expect(first.logs.peek()).toEqual([])
})

it('serializes native exports with execution and waits for borrowed memory before freeing', async () => {
  const execution = Promise.withResolvers<undefined>()
  const exporting = Promise.withResolvers<undefined>()
  const events: string[] = []
  const create = wasmRuntime.createNativeContext
  vi.spyOn(wasmRuntime, 'createNativeContext').mockImplementationOnce(
    (...args) => {
      const context = create(...args)
      const execute = context.execute.bind(context)
      const free = context.free.bind(context)
      vi.spyOn(context, 'execute').mockImplementation(async (...args) => {
        events.push('execute')
        await execution.promise
        return execute(...args)
      })
      vi.spyOn(context, 'export').mockImplementation(async () => {
        events.push('export')
        await exporting.promise
        return []
      })
      vi.spyOn(context, 'free').mockImplementation(() => {
        events.push('free')
        free()
      })
      return context
    }
  )
  const model = await runtime()
  const run = model.execute(
    snapshot('@settings(kclVersion = 3.0)\nanswer = 42')
  )
  const glb = model.exportModel({
    type: 'gltf',
    storage: 'embedded',
    presentation: 'compact',
  })
  await vi.waitFor(() => expect(events).toEqual(['execute']))
  execution.resolve(undefined)
  expect((await run).variables.answer).toMatchObject({ value: 42 })
  await vi.waitFor(() => expect(events).toEqual(['execute', 'export']))
  const closing = model.dispose()
  expect(events).not.toContain('free')
  exporting.resolve(undefined)
  await glb
  await closing
  expect(events).toEqual(['execute', 'export', 'free'])
  await expect(model.execute(snapshot('answer = 1'))).rejects.toBeInstanceOf(
    Error
  )
})

const hiddenPlane = `@settings(kclVersion = 3.0)
plane = offsetPlane(XY, offset = 10mm)
hide(plane)
`
const planeView = `front = view::named(
  "Front",
  camera = view::oriented(view::Orientation::Front),
  baseline = view::Visibility::Hide,
)
`

async function setupGlbExport(
  code = hiddenPlane + planeView,
  geometryOnly = true
) {
  const readVisibility = vi.fn<ConnectionManager['getObjectsHidden']>()
  const visibility = vi
    .fn<ConnectionManager['setObjectsHidden']>()
    .mockResolvedValue(undefined)
  const tearDown = vi.fn()
  const connection = { id: 'original' }
  const model = await runtime(wasm, createSettings(), [], {
    connection,
    geometryOnly,
    getObjectsHidden: readVisibility,
    setObjectsHidden: visibility,
    tearDown,
  })
  const state = await model.execute(snapshot(code))
  const plane = state.variables.plane
  if (plane?.type !== 'Plane') throw new Error('Missing offset plane')
  readVisibility.mockImplementation(
    async (ids) =>
      new Map(
        ids.map((id) => [id, state.namedViews?.batch.defaultView[id] === true])
      )
  )
  const native = await model.nativeContextHost.create()
  const exportScene = vi.spyOn(native, 'export').mockResolvedValue([])
  const exportGlb = () =>
    model.exportModel(
      { type: 'gltf', storage: 'binary', presentation: 'compact' },
      { includeNamedViewGeometry: true }
    )
  return {
    model,
    connection,
    readVisibility,
    visibility,
    tearDown,
    exportScene,
    exportGlb,
    id: plane.value.id,
  }
}

it('exports the unchanged scene when there are no named views', async () => {
  const { exportGlb, visibility, exportScene } =
    await setupGlbExport(hiddenPlane)
  await exportGlb()
  expect(visibility).not.toHaveBeenCalled()
  expect(exportScene).toHaveBeenCalledOnce()
})

it('never reveals geometry on a streamed connection', async () => {
  const { exportGlb, visibility, exportScene } = await setupGlbExport(
    hiddenPlane + planeView,
    false
  )
  await exportGlb()
  expect(visibility).not.toHaveBeenCalled()
  expect(exportScene).toHaveBeenCalledOnce()
})

it('exports Default and a matching named view without changing visibility', async () => {
  const { model, readVisibility, visibility } = await setupGlbExport()
  const view = model.state.peek().namedViews?.batch.namedViews[0]
  if (!view) throw new Error('Missing named view')
  const write = vi.fn(async () => 'file')
  await expect(model.runExport(undefined, write)).resolves.toBe('file')
  await expect(model.runExport(view.visibility, write)).resolves.toBe('file')
  expect(write).toHaveBeenCalledTimes(2)
  expect(readVisibility).not.toHaveBeenCalled()
  expect(visibility).not.toHaveBeenCalled()
})

it('leaves an object alone when the engine already has the requested visibility', async () => {
  const { readVisibility, visibility, exportGlb, exportScene, id } =
    await setupGlbExport()
  readVisibility.mockResolvedValueOnce(new Map([[id, false]]))
  await exportGlb()
  expect(readVisibility).toHaveBeenCalledExactlyOnceWith([id])
  expect(visibility).not.toHaveBeenCalled()
  expect(exportScene).toHaveBeenCalledOnce()
})

it('rejects a failed visibility query before changing the engine or exporting', async () => {
  const { readVisibility, visibility, exportGlb, exportScene, tearDown } =
    await setupGlbExport()
  const failure = new Error('Incomplete visibility')
  readVisibility.mockRejectedValueOnce(failure)
  await expect(exportGlb()).rejects.toBe(failure)
  expect(visibility).not.toHaveBeenCalled()
  expect(exportScene).not.toHaveBeenCalled()
  expect(tearDown).not.toHaveBeenCalled()
})

it('discards a visibility response from a replaced engine session', async () => {
  const { connection, readVisibility, visibility, exportGlb, exportScene, id } =
    await setupGlbExport()
  readVisibility.mockImplementationOnce(async () => {
    connection.id = 'replacement'
    return new Map([[id, true]])
  })
  await expect(exportGlb()).rejects.toThrow('The engine connection changed')
  expect(visibility).not.toHaveBeenCalled()
  expect(exportScene).not.toHaveBeenCalled()
})

it('restores only the changed objects before a second tab can export Default', async () => {
  const { model, visibility, id } = await setupGlbExport(`${hiddenPlane}
other = offsetPlane(XY, offset = 20mm)
unchanged = offsetPlane(XY, offset = 30mm)
front = view::named(
  "Front",
  camera = view::oriented(view::Orientation::Front),
  baseline = view::Visibility::Show,
  except = [other],
)
`)
  const { namedViews, variables } = model.state.peek()
  const view = namedViews?.batch.namedViews[0]
  if (!view || variables.other?.type !== 'Plane')
    throw new Error('Missing named view or plane')
  const other = variables.other.value.id
  const restoring = Promise.withResolvers<undefined>()
  visibility
    .mockResolvedValueOnce(undefined)
    .mockReturnValueOnce(restoring.promise)
  const failed = model.runExport(view.visibility, async () => {
    expect(visibility).toHaveBeenCalledExactlyOnceWith(
      new Map([
        [id, false],
        [other, true],
      ])
    )
    throw new Error('Native export failed')
  })
  const second = vi.fn(async () => 'default')
  const next = model.runExport(undefined, second)
  try {
    await vi.waitFor(() => expect(visibility).toHaveBeenCalledTimes(2))
    expect(visibility).toHaveBeenLastCalledWith(
      new Map([
        [id, true],
        [other, false],
      ])
    )
    expect(second).not.toHaveBeenCalled()
  } finally {
    restoring.resolve(undefined)
    await expect(failed).rejects.toThrow('Native export failed')
    await expect(next).resolves.toBe('default')
  }
})

it('rejects a queued view export when an earlier edit replaced the execution', async () => {
  const { model, visibility } = await setupGlbExport()
  const view = model.state.peek().namedViews?.batch.namedViews[0]
  if (!view) throw new Error('Missing named view')
  const edit = model.execute(snapshot(hiddenPlane))
  const write = vi.fn(async () => 'file')
  const exporting = model.runExport(view.visibility, write)
  await edit
  await expect(exporting).rejects.toThrow('The model changed before export')
  expect(visibility).not.toHaveBeenCalled()
  expect(write).not.toHaveBeenCalled()
})

it('waits for restoration before executing an edit even when every view hides the object', async () => {
  const { model, visibility, exportGlb, exportScene, id } =
    await setupGlbExport()
  const restoring = Promise.withResolvers<undefined>()
  visibility
    .mockResolvedValueOnce(undefined)
    .mockReturnValueOnce(restoring.promise)
  const revision = model.executionRevision.peek()
  const exporting = exportGlb()
  const editing = model.execute(snapshot('@settings(kclVersion = 3.0)\nx = 1'))
  try {
    await vi.waitFor(() => expect(visibility).toHaveBeenCalledTimes(2))
    expect(visibility.mock.calls).toEqual([
      [new Map([[id, false]])],
      [new Map([[id, true]])],
    ])
    expect(exportScene).toHaveBeenCalledOnce()
    expect(model.executionRevision.peek()).toBe(revision)
  } finally {
    restoring.resolve(undefined)
    await Promise.all([exporting, editing])
  }
  expect(model.executionRevision.peek()).toBe(revision + 1)
})

it.each(['reveal', 'export'])(
  'restores hidden objects after a failed %s',
  async (stage) => {
    const { visibility, exportGlb, exportScene, tearDown, id } =
      await setupGlbExport()
    const failure = new Error(stage)
    if (stage === 'reveal') visibility.mockRejectedValueOnce(failure)
    else exportScene.mockRejectedValueOnce(failure)
    await expect(exportGlb()).rejects.toBe(failure)
    expect(exportScene).toHaveBeenCalledTimes(stage === 'reveal' ? 0 : 1)
    expect(visibility).toHaveBeenLastCalledWith(new Map([[id, true]]))
    expect(tearDown).not.toHaveBeenCalled()
  }
)

it.each(['reveal', 'export'])(
  'does not restore visibility on a connection replaced during %s',
  async (stage) => {
    const { connection, visibility, exportGlb, exportScene, tearDown } =
      await setupGlbExport()
    if (stage === 'reveal') {
      visibility.mockImplementationOnce(async () => {
        connection.id = 'replacement'
        return undefined
      })
    } else {
      exportScene.mockImplementationOnce(async () => {
        connection.id = 'replacement'
        return []
      })
    }
    await expect(exportGlb()).rejects.toThrow('The engine connection changed')
    expect(exportScene).toHaveBeenCalledTimes(stage === 'reveal' ? 0 : 1)
    expect(visibility).toHaveBeenCalledOnce()
    expect(tearDown).not.toHaveBeenCalled()
  }
)

it('discards the GLB and blocks queued work if visibility cannot be restored', async () => {
  const { model, visibility, exportGlb, tearDown } = await setupGlbExport()
  visibility
    .mockResolvedValueOnce(undefined)
    .mockRejectedValueOnce(new Error('failed restore'))
  const queued = vi.fn(async () => undefined)
  await Promise.all([
    expect(exportGlb()).rejects.toThrow('Failed to restore object visibility'),
    expect(model.nativeContextHost.run(queued)).rejects.toThrow(
      'The KCL scene closed'
    ),
  ])
  expect(tearDown).toHaveBeenCalledOnce()
  expect(queued).not.toHaveBeenCalled()
})

it('updates streamed edge visibility when settings change with unchanged KCL', async () => {
  const settings = createSettings()
  const requests: EngineCommand[] = []
  const model = await runtime(wasm, settings, requests)
  const source = snapshot('@settings(kclVersion = 3.0)\nanswer = 42')
  settings.modeling.highlightEdges.user = false
  await model.execute(source)
  const commands = () =>
    requests.flatMap((request) =>
      request.type === 'modeling_cmd_batch_req'
        ? request.requests.map((item) => item.cmd)
        : request.type === 'modeling_cmd_req'
          ? [request.cmd]
          : []
    )
  expect(commands()).toContainEqual({
    type: 'edge_lines_visible',
    hidden: true,
  })
  requests.length = 0
  settings.modeling.highlightEdges.user = true
  await model.execute(source)
  expect(commands()).toContainEqual({
    type: 'edge_lines_visible',
    hidden: false,
  })
})

it('reapplies streamed backface settings without changing the native scene generation', async () => {
  const settings = createSettings()
  const requests: EngineCommand[] = []
  const model = await runtime(wasm, settings, requests)
  const source = snapshot('@settings(kclVersion = 3.0)\nanswer = 42')
  await model.execute(source)
  const generation = model.state.peek().engineSceneGeneration
  requests.length = 0
  settings.modeling.backfaceColor.user = '#00ff00'
  await model.execute(source)
  const commands = requests.flatMap((request) =>
    request.type === 'modeling_cmd_batch_req'
      ? request.requests.map((item) => item.cmd)
      : request.type === 'modeling_cmd_req'
        ? [request.cmd]
        : []
  )
  expect(commands).toContainEqual(
    expect.objectContaining({
      type: 'set_default_system_properties',
      backface_color: { r: 0, g: 1, b: 0, a: 1 },
    })
  )
  expect(model.state.peek().engineSceneGeneration).toBe(generation)
})

it('publishes file units and execution timing independently for each scene', async () => {
  const first = await runtime(),
    second = await runtime()
  await first.execute(
    snapshot('@settings(kclVersion = 3.0, defaultLengthUnit = in)\nanswer = 42')
  )
  await second.execute(
    snapshot('@settings(kclVersion = 3.0, defaultLengthUnit = mm)\nanswer = 5')
  )
  expect(first.fileSettings.peek().defaultLengthUnit).toBe('in')
  expect(second.fileSettings.peek().defaultLengthUnit).toBe('mm')
  expect(first.ast.peek()).not.toBeNull()
  expect(first.executionElapsedMs.peek()).toBeGreaterThanOrEqual(0)
  expect(first.executing.peek()).toBe(false)
  await first.execute(snapshot('@settings(kclVersion = 3.0)\nanswer = 43'))
  expect(first.fileSettings.peek().defaultLengthUnit).toBe('mm')
  expect(first.executionRevision.peek()).toBe(2)
  expect(second.executionRevision.peek()).toBe(1)
})

it.each(['execute', 'drain'] as const)(
  'preserves a rejected Error from %s, releases tracking, and accepts the next run',
  async (stage) => {
    const failure = new Error('The engine operation failed')
    let failNext = true
    const stopTracking = vi.fn()
    const create = wasmRuntime.createNativeContext
    vi.spyOn(wasmRuntime, 'createNativeContext').mockImplementationOnce(
      (...args) => {
        const context = create(...args)
        const execute = context.execute.bind(context)
        vi.spyOn(context, 'execute').mockImplementation(async (...args) => {
          if (stage === 'execute' && failNext) {
            failNext = false
            throw failure
          }
          return execute(...args)
        })
        return context
      }
    )
    const model = await runtime(wasm, createSettings(), [], {
      trackExecution: () => stopTracking,
      waitForAllModelingCommands: async () => {
        if (stage === 'drain' && failNext) {
          failNext = false
          throw failure
        }
        return []
      },
    })
    const done = vi.fn()
    model.events.addEventListener(SceneExecutionEvents.ExecutionDone, done)
    const source = snapshot('@settings(kclVersion = 3.0)\nanswer = 42')
    await expect(model.execute(source)).rejects.toBe(failure)
    expect(model.logs.peek()).toEqual(
      stage === 'drain' ? ['Error: The engine operation failed'] : []
    )
    expect(model.executing.peek()).toBe(false)
    expect(model.failed.peek()).toBe(true)
    expect(stopTracking).toHaveBeenCalledOnce()
    expect(done.mock.calls[0][0].detail).toMatchObject({
      successful: false,
      hasErrors: true,
    })
    expect((await model.execute(source)).variables.answer).toMatchObject({
      value: 42,
    })
    expect(model.failed.peek()).toBe(false)
    expect(stopTracking).toHaveBeenCalledTimes(2)
    expect(model.logs.peek()).toEqual([])
    expect(done).toHaveBeenCalledTimes(2)
    expect(done.mock.calls[1][0].detail).toMatchObject({
      successful: true,
      hasErrors: false,
    })
  }
)

it('reports a transport abort as an interrupted execution without a KCL diagnostic', async () => {
  const model = await runtime(wasm, createSettings(), [], {
    sendModelingCommandFromWasm: async () => {
      throw new DOMException('Disconnected', 'AbortError')
    },
  })
  const done = vi.fn()
  model.events.addEventListener(SceneExecutionEvents.ExecutionDone, done)
  await expect(
    model.execute(snapshot('@settings(kclVersion = 3.0)\nanswer = 1'))
  ).rejects.toMatchObject({
    kind: 'execution_interrupted',
  })
  expect(model.logs.peek()).toEqual([])
  expect(done.mock.calls[0][0].detail).toMatchObject({
    successful: false,
    isInterrupted: true,
    hasErrors: false,
  })
})

it('shows an unexpected transport failure even when its message mentions teardown', async () => {
  const model = await runtime(wasm, createSettings(), [], {
    sendModelingCommandFromWasm: async () => {
      throw new Error(
        'no connection to send on, connection manager called tearDown()'
      )
    },
  })
  await expect(
    model.execute(snapshot('@settings(kclVersion = 3.0)\nanswer = 1'))
  ).rejects.toMatchObject({ kind: 'engine' })
  expect(model.logs.peek()).toEqual([expect.stringContaining('tearDown')])
})

it('retains partial native error output while releasing execution tracking', async () => {
  const stopTracking = vi.fn()
  const model = await runtime(wasm, createSettings(), [], {
    trackExecution: () => stopTracking,
  })
  const failure = await model
    .execute(snapshot('@settings(kclVersion = 3.0)\nanswer = missingValue'))
    .catch((cause: unknown) => cause)
  if (
    !(failure instanceof Error) ||
    !('artifactGraph' in failure) ||
    !('defaultPlanes' in failure) ||
    !('engineSceneGeneration' in failure)
  )
    return expect.fail('Expected a native error with partial output')
  expect(model.state.peek()).toMatchObject({
    artifactGraph: failure.artifactGraph,
    defaultPlanes: failure.defaultPlanes,
    engineSceneGeneration: failure.engineSceneGeneration,
  })
  expect(model.executing.peek()).toBe(false)
  expect(model.failed.peek()).toBe(true)
  expect(model.logs.peek()).toEqual([expect.stringContaining('missingValue')])
  expect(stopTracking).toHaveBeenCalledOnce()
})

it('waits for native execution and command draining before closing, without publishing late output', async () => {
  const execution = Promise.withResolvers<undefined>()
  const commands = Promise.withResolvers<undefined>()
  const calls: string[] = []
  const create = wasmRuntime.createNativeContext
  vi.spyOn(wasmRuntime, 'createNativeContext').mockImplementationOnce(
    (...args) => {
      const context = create(...args)
      const execute = context.execute.bind(context)
      const free = context.free.bind(context)
      vi.spyOn(context, 'execute').mockImplementation(async (...args) => {
        calls.push('execute')
        await execution.promise
        return execute(...args)
      })
      vi.spyOn(context, 'export').mockImplementation(async () => {
        calls.push('export')
        return []
      })
      vi.spyOn(context, 'free').mockImplementation(() => {
        calls.push('free')
        free()
      })
      return context
    }
  )
  const model = await runtime(wasm, createSettings(), [], {
    trackExecution: () => () => calls.push('stop'),
    waitForAllModelingCommands: async () => {
      calls.push('drain')
      await commands.promise
      return []
    },
  })
  const baseline = model.state.peek()
  const done = vi.fn()
  model.events.addEventListener(SceneExecutionEvents.ExecutionDone, done)
  const run = model.execute(
    snapshot('@settings(kclVersion = 3.0)\nanswer = 42')
  )
  const queued = model.exportModel({
    type: 'gltf',
    storage: 'embedded',
    presentation: 'compact',
  })
  const rejectedRun = expect(run).rejects.toThrow('The KCL scene closed')
  const rejectedExport = expect(queued).rejects.toThrow('The KCL scene closed')
  try {
    await vi.waitFor(() => expect(calls).toEqual(['execute']))
    const closing = model.dispose()
    execution.resolve(undefined)
    await vi.waitFor(() => expect(calls).toEqual(['execute', 'drain']))
    expect(model.executing.peek()).toBe(true)
    commands.resolve(undefined)
    await Promise.all([rejectedRun, rejectedExport, closing])
    expect(calls).toEqual(['execute', 'drain', 'stop', 'free'])
    expect(model.state.peek()).toBe(baseline)
    expect(model.executing.peek()).toBe(false)
    expect(done).not.toHaveBeenCalled()
  } finally {
    execution.resolve(undefined)
    commands.resolve(undefined)
  }
})

it('captures native settings before waiting behind an earlier execution', async () => {
  const settings = createSettings()
  settings.modeling.defaultUnit.user = 'mm'
  const pending = Promise.withResolvers<undefined>()
  const configurations: object[] = []
  const create = wasmRuntime.createNativeContext
  vi.spyOn(wasmRuntime, 'createNativeContext').mockImplementationOnce(
    (...args) => {
      const context = create(...args)
      const execute = context.execute.bind(context)
      vi.spyOn(context, 'execute').mockImplementation(async (...args) => {
        configurations.push(JSON.parse(args[2]))
        if (configurations.length === 1) await pending.promise
        return execute(...args)
      })
      return context
    }
  )
  const model = await runtime(wasm, settings)
  const source = snapshot('@settings(kclVersion = 3.0)\nanswer = 42')
  const first = model.execute(source)
  await vi.waitFor(() => expect(configurations).toHaveLength(1))
  settings.modeling.defaultUnit.user = 'in'
  const queued = model.execute(source)
  settings.modeling.defaultUnit.user = 'mm'
  pending.resolve(undefined)
  await Promise.all([first, queued])
  expect(configurations).toMatchObject([
    { settings: { modeling: { base_unit: 'mm' } } },
    { settings: { modeling: { base_unit: 'in' } } },
  ])
})

it('distinguishes a starter file and setup values from the first model geometry', async () => {
  const settings = createTestKclExecutionSettings(() => createSettings())
  const hasGeometry = (text: string) =>
    snapshotHasModelGeometry(
      snapshot(text),
      Promise.resolve(wasm),
      settings.configuration.peek(),
      new AbortController().signal
    )
  const settingsLine = '@settings(defaultLengthUnit = mm, kclVersion = 3.0)'
  await expect(hasGeometry(settingsLine)).resolves.toBe(false)
  await expect(
    hasGeometry(settingsLine + '\nradiusValue = 10mm')
  ).resolves.toBe(false)
  await expect(
    hasGeometry(`${settingsLine}
radiusValue = 10mm
profile = sketch(on = XY) {
  perimeter = circle(start = [var 10mm, var 0mm], center = [var 0mm, var 0mm])
  coincident([perimeter.center, ORIGIN])
  radius(perimeter) == radiusValue
  horizontal([perimeter.center, perimeter.start])
}
body = extrude(region(segments = [profile.perimeter]), length = 5mm)
`)
  ).resolves.toBe(true)
})

it('evaluates Variables from captured imports without exposing a native context', async () => {
  const settings = createTestKclExecutionSettings(() => createSettings())
  const input = snapshot(
    '@settings(kclVersion = 3.0)\nimport width from "dimensions.kcl"\nanswer = width * 2',
    {
      '/model/dimensions.kcl': '@settings(kclVersion = 3.0)\nexport width = 21',
    }
  )
  expect(Reflect.has(wasm, 'Context')).toBe(false)
  const evaluate = () =>
    evaluateVariables(
      input,
      Promise.resolve(wasm),
      settings.configuration.peek(),
      new AbortController().signal
    )
  const first = await evaluate()
  if (first instanceof Error) return expect.fail(first.message)
  expect(first.variables.answer).toMatchObject({ type: 'Number', value: 42 })
  input.files.set(
    '/model/dimensions.kcl',
    new TextEncoder().encode('@settings(kclVersion = 3.0)\nexport width = 22')
  )
  const second = await evaluate()
  if (second instanceof Error) return expect.fail(second.message)
  expect(second.variables.answer).toMatchObject({ type: 'Number', value: 44 })
})

it('waits for borrowed legacy work before freeing the native context and rejects later borrows', async () => {
  const freed = vi.fn()
  const create = wasmRuntime.createNativeContext
  vi.spyOn(wasmRuntime, 'createNativeContext').mockImplementationOnce(
    (...args) => {
      const context = create(...args)
      const free = context.free.bind(context)
      vi.spyOn(context, 'free').mockImplementation(() => {
        freed()
        free()
      })
      return context
    }
  )
  const model = await runtime()
  const started = Promise.withResolvers<undefined>(),
    release = Promise.withResolvers<undefined>()
  const work = model.nativeContextHost.run(async () => {
    started.resolve(undefined)
    await release.promise
  })
  await started.promise
  const closing = model.dispose()
  expect(freed).not.toHaveBeenCalled()
  release.resolve(undefined)
  await work
  await closing
  expect(freed).toHaveBeenCalledOnce()
  await expect(model.nativeContextHost.create()).rejects.toThrow('closed')
  await expect(model.nativeContextHost.run(async () => {})).rejects.toThrow(
    'closed'
  )
})

it('delivers replies during queued work and waits for pending replies before freeing native memory', async () => {
  const freed = vi.fn()
  const create = wasmRuntime.createNativeContext
  vi.spyOn(wasmRuntime, 'createNativeContext').mockImplementationOnce(
    (...args) => {
      const context = create(...args)
      const free = context.free.bind(context)
      vi.spyOn(context, 'free').mockImplementation(() => {
        freed()
        free()
      })
      return context
    }
  )
  const model = await runtime()
  const operationStarted = Promise.withResolvers<undefined>()
  const releaseOperation = Promise.withResolvers<undefined>()
  const releaseResponse = Promise.withResolvers<undefined>()
  const responseStarted = Promise.withResolvers<undefined>()
  const work = model.nativeContextHost.run(async () => {
    operationStarted.resolve(undefined)
    await releaseOperation.promise
  })
  try {
    await operationStarted.promise
    const closing = model.dispose()
    const response = model.nativeContextHost.deliverResponse(async () => {
      responseStarted.resolve(undefined)
      await releaseResponse.promise
    })
    await responseStarted.promise
    expect(freed).not.toHaveBeenCalled()
    releaseOperation.resolve(undefined)
    await work
    expect(freed).not.toHaveBeenCalled()
    releaseResponse.resolve(undefined)
    await Promise.all([response, closing])
    expect(freed).toHaveBeenCalledOnce()
    await expect(
      model.nativeContextHost.deliverResponse(async () => {})
    ).rejects.toThrow('closed')
  } finally {
    releaseOperation.resolve(undefined)
    releaseResponse.resolve(undefined)
  }
})

it('skips acknowledged machine edits but waits for their owner before executing changed imports', async () => {
  const execute = vi.fn()
  const create = wasmRuntime.createNativeContext
  vi.spyOn(wasmRuntime, 'createNativeContext').mockImplementationOnce(
    (...args) => {
      const context = create(...args)
      const run = context.execute.bind(context)
      vi.spyOn(context, 'execute').mockImplementation((...args) => {
        execute()
        return run(...args)
      })
      return context
    }
  )
  const model = await runtime()
  const code =
    '@settings(kclVersion = 3.0)\nimport width from "dimensions.kcl"\nanswer = width * 3'
  await model.execute(
    snapshot(code, {
      '/model/dimensions.kcl': '@settings(kclVersion = 3.0)\nexport width = 7',
    })
  )
  const release = Promise.withResolvers<undefined>()
  let releaseLease = () => {}
  const invalidated = vi.fn(async () => {
    await release.promise
    releaseLease()
  })
  const lease = model.borrowModel(invalidated)
  if (lease instanceof Error) throw lease
  releaseLease = lease.release
  try {
    const edited = code.replace('width * 3', 'width * 4')
    lease.source(edited)
    await model.execute(
      snapshot(edited, {
        '/model/dimensions.kcl':
          '@settings(kclVersion = 3.0)\nexport width = 7',
      })
    )
    expect(execute).toHaveBeenCalledOnce()
    const rerun = model.execute(
      snapshot(edited, {
        '/model/dimensions.kcl':
          '@settings(kclVersion = 3.0)\nexport width = 21',
      })
    )
    await vi.waitFor(() => expect(invalidated).toHaveBeenCalledOnce())
    expect(execute).toHaveBeenCalledOnce()
    release.resolve(undefined)
    expect((await rerun).variables.answer).toMatchObject({
      type: 'Number',
      value: 84,
    })
    lease.source('stale source')
    expect(
      new TextDecoder().decode(
        model.sources.peek()?.files.get('/model/main.kcl')
      )
    ).toBe(edited)
  } finally {
    release.resolve(undefined)
    lease.release()
  }
})

it('uses a retained configuration when deciding whether an editing owner can reuse its native model', async () => {
  const settings = createSettings()
  settings.modeling.defaultUnit.user = 'mm'
  const configurations: object[] = []
  const create = wasmRuntime.createNativeContext
  vi.spyOn(wasmRuntime, 'createNativeContext').mockImplementationOnce(
    (...args) => {
      const context = create(...args)
      const run = context.execute.bind(context)
      vi.spyOn(context, 'execute').mockImplementation((...args) => {
        configurations.push(JSON.parse(args[2]))
        return run(...args)
      })
      return context
    }
  )
  const model = await runtime(wasm, settings)
  const source = snapshot('@settings(kclVersion = 3.0)\nanswer = 42')
  const millimeters = createTestKclExecutionSettings(
    () => settings
  ).configuration.peek()
  await model.execute(source, millimeters)
  settings.modeling.defaultUnit.user = 'in'
  let release = () => {}
  const invalidated = vi.fn(async () => release())
  const lease = model.borrowModel(invalidated)
  if (lease instanceof Error) throw lease
  release = lease.release
  // A refresh can retain the previous configuration while newer preferences exist.
  await model.execute(source, millimeters)
  expect(invalidated).not.toHaveBeenCalled()
  expect(configurations).toHaveLength(1)
  const inches = createTestKclExecutionSettings(
    () => settings
  ).configuration.peek()
  await model.execute(source, inches)
  expect(invalidated).toHaveBeenCalledOnce()
  expect(configurations).toMatchObject([
    { settings: { modeling: { base_unit: 'mm' } } },
    { settings: { modeling: { base_unit: 'in' } } },
  ])
})

it('releases a borrowed native context once when disposal is requested concurrently', async () => {
  const freed = vi.fn()
  const create = wasmRuntime.createNativeContext
  vi.spyOn(wasmRuntime, 'createNativeContext').mockImplementationOnce(
    (...args) => {
      const context = create(...args)
      const free = context.free.bind(context)
      vi.spyOn(context, 'free').mockImplementation(() => {
        freed()
        if (freed.mock.calls.length === 1) free()
      })
      return context
    }
  )
  const model = await runtime()
  const pending = Promise.withResolvers<undefined>()
  let release = () => {}
  const lease = model.borrowModel(async () => {
    await pending.promise
    release()
  })
  if (lease instanceof Error) throw lease
  release = lease.release
  const first = model.dispose()
  const second = model.dispose()
  expect(freed).not.toHaveBeenCalled()
  pending.resolve(undefined)
  await Promise.all([first, second])
  expect(freed).toHaveBeenCalledOnce()
})

it('reports incomplete KCL to Code without replacing the borrowed sketch model', async () => {
  const model = await runtime()
  const code = '@settings(kclVersion = 3.0)\nanswer = 42'
  await model.execute(snapshot(code))
  const invalidate = vi.fn(async () => {})
  const lease = model.borrowModel(invalidate)
  if (lease instanceof Error) throw lease
  try {
    const before = model.sources.peek()
    const incomplete = code + '\nwidth = ('
    expect(lease.editSketchSource(incomplete)).toBe('defer')
    await expect(model.execute(snapshot(incomplete))).rejects.toMatchObject({
      diagnostics: expect.arrayContaining([
        expect.objectContaining({ severity: 'error' }),
      ]),
    })
    expect(model.sources.peek()).toBe(before)
    expect(model.state.peek().variables.answer).toMatchObject({ value: 42 })
    expect(invalidate).not.toHaveBeenCalled()
    const fixed = incomplete + '2)'
    expect(lease.editSketchSource(fixed)).toBeUndefined()
    await model.execute(snapshot(fixed))
    expect(invalidate).not.toHaveBeenCalled()
  } finally {
    lease.release()
  }
})

it('interrupts an active run once and clears its executing state after native cleanup', async () => {
  const pending = Promise.withResolvers<Uint8Array>()
  const sent = Promise.withResolvers<undefined>()
  const reject = vi.fn(() =>
    pending.reject(new DOMException('Superseded', 'AbortError'))
  )
  const model = await runtime(wasm, createSettings(), [], {
    sendModelingCommandFromWasm: async () => {
      sent.resolve(undefined)
      return pending.promise
    },
    rejectAllModelingCommands: reject,
  })
  model.interrupt()
  expect(reject).not.toHaveBeenCalled()
  const run = model.execute(snapshot('@settings(kclVersion = 3.0)\nanswer = 1'))
  await sent.promise
  model.interrupt()
  model.interrupt()
  await expect(run).rejects.toMatchObject({ kind: 'execution_interrupted' })
  expect(reject).toHaveBeenCalledOnce()
  expect(model.executing.peek()).toBe(false)
  expect(model.logs.peek()).toEqual([])
})

it('uses the requested STEP representation when switching from preview to inspection', async ({
  onTestFinished,
}) => {
  const imports: unknown[] = []
  // Native imports wait for a response with a browser timer. Vitest runs in Node.
  const schedule = globalThis.setTimeout
  const timers = new Set<number>()
  vi.stubGlobal('setTimeout', (fn: () => void, ms: number) => {
    const id = Number(schedule(fn, ms))
    timers.add(id)
    return id
  })
  onTestFinished(() => {
    for (const id of timers) clearTimeout(id)
    vi.unstubAllGlobals()
  })
  vi.stubGlobal('WorkerGlobalScope', {
    [Symbol.hasInstance]: (value: unknown) => value === globalThis,
  })
  const model = await runtime(wasm, createSettings(), [], {
    fireModelingCommandFromWasm(id, _range, json, _ranges, respond) {
      const request = JSON.parse(json)
      if (request.cmd?.type === 'import_files') {
        imports.push(request.cmd.format)
        const reply = encode({
          success: true,
          request_id: id,
          resp: {
            type: 'modeling',
            data: {
              modeling_response: {
                type: 'import_files',
                data: { object_id: id },
              },
            },
          },
        })
        queueMicrotask(() => void respond?.(reply))
      }
      return undefined
    },
  })
  const bytes = await readFile('rust/kcl-lib/tests/inputs/cube.step')
  for (const representation of ['mesh', 'brep'] as const) {
    const result = await model.execute(
      stepSnapshot(new Uint8Array(bytes), representation)
    )
    expect(result.artifactGraph.size).toBeGreaterThan(0)
  }
  expect(imports).toMatchObject([
    { type: 'step', target_representation: 'mesh' },
    { type: 'step', target_representation: 'brep' },
  ])
})

function linkedAreas() {
  const acquire = createLocalExecutions()
  const transports: ConnectionManager[] = []
  const executor = {}
  const settingsActor = createTestSettings().actor
  const manager = () => new ConnectionManager({ settingsActor })
  const released = vi.fn()
  const replaceScene = vi.fn()
  const detachFromPresentation = vi.fn()
  const open = vi.fn(async () => {
    const transport = manager()
    transports.push(transport)
    vi.spyOn(transport, 'isReady', 'get').mockReturnValue(true)
    return {
      manager: transport,
      detachFromPresentation,
      connection: {
        presentation: 'local' as const,
        id: transport.id,
        mediaStream: undefined,
        send: vi.fn(),
        resize: vi.fn(),
        attachVideo: vi.fn(),
        dispose: vi.fn(),
      },
      runtime: await runtime(wasm, createSettings(), [], {
        geometryOnly: true,
      }),
      release: async (cleanup: Promise<void>) => {
        await cleanup
        released(transport.id)
      },
    }
  })
  const area = async (signal = new AbortController().signal) => {
    const { shared, release } = requireSuccess(
      await acquire(
        executor,
        wasm,
        undefined,
        undefined,
        open,
        signal,
        () => ''
      )
    )
    const commands = manager()
    const view = localView(
      shared,
      commands,
      open,
      signal,
      undefined,
      replaceScene
    )
    return {
      ...view,
      commands,
      async dispose() {
        await view.runtime.dispose()
        await release()
      },
    }
  }
  return {
    area,
    open,
    released,
    replaceScene,
    detachFromPresentation,
    transports,
  }
}

it('sends live previews only to local views attached to the executing model', async () => {
  const { area, transports } = linkedAreas()
  const previews: string[] = []
  const endings: string[] = []
  function observe(commands: ConnectionManager, name: string) {
    commands.executionBatchPreview = async () => {
      previews.push(name)
    }
    commands.endExecutionPreview = () => endings.push(name)
  }
  async function check(transport: ConnectionManager, ...expected: string[]) {
    transport.connection = {} as Connection
    vi.spyOn(transport, 'sendCommand').mockResolvedValue([
      {
        success: true,
        resp: { type: 'modeling_batch', data: { responses: {} } },
      },
    ])
    const finish = transport.trackExecution()
    try {
      await transport.sendModelingCommandFromWasm(
        'batch',
        '[0,0,0]',
        JSON.stringify({
          type: 'modeling_cmd_batch_req',
          batch_id: 'batch',
          requests: [
            {
              cmd_id: 'extrude',
              cmd: { type: 'extrude', target: 'profile', distance: 5 },
            },
          ],
          responses: true,
        }),
        '{}'
      )
      await transport.sendModelingCommandFromWasm(
        'end',
        '[0,0,0]',
        JSON.stringify({
          type: 'modeling_cmd_req',
          cmd_id: 'end',
          cmd: { type: 'end_execution' },
        }),
        '{}'
      )
    } finally {
      finish()
    }
    expect(previews.splice(0).sort()).toEqual(expected)
    expect(endings.splice(0).sort()).toEqual(expected)
  }
  const a = await area()
  observe(a.commands, 'a')
  const [shared] = transports
  await check(shared, 'a')
  const b = await area()
  observe(b.commands, 'b')
  await check(shared, 'a', 'b')

  await a.runtime.execute(snapshot('@settings(kclVersion = 3.0)\nx = 1'))
  const edit = requireSuccess(
    a.runtime.borrowModel(async (): Promise<void> => edit.release())
  )
  await a.runtime.nativeContextHost.forkForSketch?.()
  const draft = transports[1]
  await check(shared, 'b')
  await check(draft, 'a')
  shared.executionIsStale = true
  expect(b.commands.executionIsStale).toBe(true)
  expect(a.commands.executionIsStale).toBe(false)
  shared.executionIsStale = false

  await a.rejoin()
  await check(draft)
  await check(shared, 'a', 'b')
  await b.dispose()
  await check(shared, 'a')
  await a.dispose()
})

it('edits the only local view in place and shares the completed model again', async () => {
  const { area, open, replaceScene, detachFromPresentation } = linkedAreas()
  const a = await area()
  const input = snapshot('@settings(kclVersion = 3.0)\nx = 1')
  const result = await a.runtime.execute(input)
  const original = await a.runtime.nativeContextHost.create()
  const edit = requireSuccess(
    a.runtime.borrowModel(async (): Promise<void> => edit.release())
  )
  expect(await a.runtime.nativeContextHost.forkForSketch?.()).toBeUndefined()
  expect(a.isDraft()).toBe(true)
  expect(await a.runtime.nativeContextHost.create()).toBe(original)
  edit.publish('@settings(kclVersion = 3.0)\nx = 1', {
    ...result,
    variables: {},
  })
  const duringEdit = snapshot('@settings(kclVersion = 3.0)\nx = 1')
  expect((await a.runtime.execute(duringEdit)).variables.x).toBeUndefined()
  edit.publish('@settings(kclVersion = 3.0)\nx = 1', result)
  await a.rejoin()
  expect(a.isDraft()).toBe(false)
  expect(detachFromPresentation).not.toHaveBeenCalled()
  const b = await area()
  expect(detachFromPresentation).toHaveBeenCalledOnce()
  expect(await b.runtime.execute(duringEdit)).toEqual(result)
  expect(b.runtime.executionRevision.peek()).toBe(1)
  expect(open).toHaveBeenCalledOnce()
  expect(replaceScene).not.toHaveBeenCalled()
  await a.dispose()
  await b.dispose()
})

it('keeps an in-place sketch private from a viewport opened mid-edit', async () => {
  const { area, replaceScene } = linkedAreas()
  const a = await area()
  const input = snapshot('@settings(kclVersion = 3.0)\nx = 1')
  const result = await a.runtime.execute(input)
  const edit = requireSuccess(
    a.runtime.borrowModel(async (): Promise<void> => edit.release())
  )
  await a.runtime.nativeContextHost.forkForSketch?.()
  edit.publish('@settings(kclVersion = 3.0)\nx = 1', {
    ...result,
    variables: {},
  })
  const b = await area()
  const complete = await b.runtime.execute(input)
  expect(complete.variables.x).toMatchObject({ value: 1 })
  expect(a.runtime.state.peek().variables.x).toBeUndefined()
  await a.rejoin()
  expect(replaceScene).toHaveBeenCalledOnce()
  await a.dispose()
  expect(await b.runtime.execute(input)).toBe(complete)
  await b.dispose()
})

it('runs one local capture, keeps the draft private and rejoins the completed model', async () => {
  const { area, open, released, detachFromPresentation } = linkedAreas()
  const [a, b] = await Promise.all([area(), area()])
  expect(detachFromPresentation).toHaveBeenCalledOnce()
  const initial = snapshot('@settings(kclVersion = 3.0)\nwidth = 2')
  const [first, second] = await Promise.all([
    a.runtime.execute(initial),
    b.runtime.execute(initial),
  ])
  expect(first).toBe(second)
  expect(a.runtime.executionRevision.peek()).toBe(1)
  expect(open).toHaveBeenCalledOnce()
  expect(a.commands).not.toBe(b.commands)
  const program = a.runtime.ast.peek()
  if (!program) throw new Error('Expected an executed program')
  const { results } = createModelingResults(
    initial.src,
    a.runtime.executedSource,
    a.runtime,
    signal(program)
  )
  const { execStateSignal, variablesSignal, logsSignal } = results
  expect(execStateSignal.peek()).toBe(first)
  expect(variablesSignal.peek()).toBe(first.variables)
  expect(logsSignal.peek()).toBe(a.runtime.logs.peek())
  const editing = requireSuccess(
    a.runtime.borrowModel(async (): Promise<void> => editing.release())
  )
  const idle = requireSuccess(
    b.runtime.borrowModel(async (): Promise<void> => idle.release())
  )
  await a.runtime.nativeContextHost.forkForSketch?.()
  expect(open).toHaveBeenCalledTimes(2)
  const text = '@settings(kclVersion = 3.0)\nwidth = 3'
  editing.source(text)
  editing.publish(text, { ...first, variables: {} })
  expect(a.runtime.state.peek().variables.width).toBeUndefined()
  expect(execStateSignal.peek()).toBe(a.runtime.state.peek())
  expect(variablesSignal.peek().width).toBeUndefined()
  expect(logsSignal.peek()).toBe(a.runtime.logs.peek())
  expect(b.runtime.state.peek()).toBe(second)
  const updated = snapshot(text)
  await a.runtime.execute(updated)
  const final = await b.runtime.execute(updated)
  expect(final.variables.width).toMatchObject({ value: 3 })
  expect(a.runtime.state.peek()).not.toBe(final)
  await a.rejoin()
  expect(a.runtime.state.peek()).toBe(final)
  expect(execStateSignal.peek()).toBe(final)
  expect(variablesSignal.peek()).toBe(final.variables)
  expect(logsSignal.peek()).toBe(b.runtime.logs.peek())
  expect(released).toHaveBeenCalledOnce()
  await a.dispose()
  expect(released).toHaveBeenCalledOnce()
  expect(await b.runtime.execute(updated)).toBe(final)
  await b.dispose()
  expect(released).toHaveBeenCalledTimes(2)
})

it('replays an existing model to a late viewport without rerunning or resetting its sibling', async () => {
  const { area, open } = linkedAreas()
  const a = await area()
  const input = snapshot('@settings(kclVersion = 3.0)\nx = 1')
  const result = await a.runtime.execute(input)
  const b = await area()
  const first = vi.fn(),
    second = vi.fn()
  a.runtime.events.addEventListener(SceneExecutionEvents.ExecutionDone, first)
  b.runtime.events.addEventListener(SceneExecutionEvents.ExecutionDone, second)
  expect(await b.runtime.execute(input)).toBe(result)
  expect(first).not.toHaveBeenCalled()
  expect(second).toHaveBeenCalledOnce()
  expect(open).toHaveBeenCalledOnce()
  await b.dispose()
  await a.dispose()
})

it('leaves the shared model usable after a failed sketch connection', async () => {
  const { area, open } = linkedAreas()
  const [a, b] = await Promise.all([area(), area()])
  const input = snapshot('@settings(kclVersion = 3.0)\nx = 1')
  const result = await a.runtime.execute(input)
  const edit = requireSuccess(
    a.runtime.borrowModel(async (): Promise<void> => edit.release())
  )
  open.mockRejectedValueOnce(new Error('disconnected'))
  await expect(a.runtime.nativeContextHost.forkForSketch?.()).rejects.toThrow(
    'disconnected'
  )
  expect(a.runtime.state.peek()).toBe(result)
  await b.dispose()
  await a.dispose()
})

it('finishes a settings change on the shared runtime when it retires a sketch', async () => {
  const { area, released } = linkedAreas()
  const [a, b] = await Promise.all([area(), area()])
  const initial = snapshot('@settings(kclVersion = 3.0)\nx = 1')
  await a.runtime.execute(initial)
  const edit = requireSuccess(
    a.runtime.borrowModel(async (): Promise<void> => edit.release())
  )
  await a.runtime.nativeContextHost.forkForSketch?.()
  const newer = snapshot('@settings(kclVersion = 3.0)\nx = 2')
  const updated = await a.runtime.execute(newer, {})
  expect(updated.variables.x).toMatchObject({ value: 2 })
  expect(a.isDraft()).toBe(false)
  expect(released).toHaveBeenCalledOnce()
  await a.dispose()
  await b.dispose()
})

it('drops a late fork without releasing the other viewport', async () => {
  const { area, open, released } = linkedAreas()
  const [a, b] = await Promise.all([area(), area()])
  const initial = snapshot('@settings(kclVersion = 3.0)\nx = 1')
  const result = await a.runtime.execute(initial)
  const edit = requireSuccess(
    a.runtime.borrowModel(async (): Promise<void> => edit.release())
  )
  const pending = Promise.withResolvers<Awaited<ReturnType<typeof open>>>()
  const model = await open()
  open.mockReturnValueOnce(pending.promise)
  const fork = a.runtime.nativeContextHost.forkForSketch?.()
  await a.dispose()
  pending.resolve(model)
  await expect(fork).rejects.toThrow('model changed')
  expect(released).toHaveBeenCalledOnce()
  expect(await b.runtime.execute(initial)).toBe(result)
  await b.dispose()
})

it('reports only the current KCL run, including warnings and parse failures without a Code view', async () => {
  const model = await runtime()
  const code = '@settings(kclVersion = 3.0)\nanswer = PI * 2'
  const successfulSources = snapshot(code)
  const result = await model.execute(successfulSources)
  const output = { running: false, stale: false, successfulSources, result }
  expect(executionDiagnostics(output, code)).toMatchObject([
    { severity: 'warning' },
  ])
  const invalid = '@settings(kclVersion = 3.0)\nanswer = missingValue'
  const invalidSources = snapshot(invalid)
  const failure = await model
    .execute(invalidSources)
    .catch((cause: unknown) => cause)
  if (!(failure instanceof Error))
    throw new Error('Expected an undefined variable')
  expect(
    executionDiagnostics(
      { ...output, error: failure, failedSources: invalidSources },
      invalid
    )
  ).toMatchObject([
    {
      severity: 'error',
      from: invalid.indexOf('missingValue'),
      message: expect.stringContaining('missingValue'),
    },
  ])
  const incomplete = code + '\nwidth = ('
  const failedSources = snapshot(incomplete)
  const error = await model
    .execute(failedSources)
    .catch((cause: unknown) => cause)
  if (!(error instanceof Error)) throw new Error('Expected invalid KCL')
  const failed = { ...output, failedSources, error, stale: true }
  expect(executionDiagnostics(failed, incomplete)).toEqual(
    expect.arrayContaining([expect.objectContaining({ severity: 'error' })])
  )
  expect(executionDiagnostics(failed, code)).toEqual([])
  expect(
    executionDiagnostics({ ...failed, running: true }, incomplete)
  ).toEqual([])
})

it('preserves the failing file and range through nested imports', async () => {
  const model = await runtime()
  const settings = '@settings(kclVersion = 3.0)\n'
  const code =
    settings +
    'import assemblyValue from "assembly.kcl"\nanswer = assemblyValue'
  const broken = settings + '// π\nexport brokenValue = missingName + 1'
  const failedSources = snapshot(code, {
    '/model/assembly.kcl':
      settings +
      'import brokenValue from "broken.kcl"\nexport assemblyValue = brokenValue',
    '/model/broken.kcl': broken,
  })
  const error = await model.execute(failedSources).catch((e: unknown) => e)
  if (!(error instanceof Error)) throw new Error('Expected nested failure')
  const diagnostics = executionDiagnostics(
    { error, failedSources, running: false, stale: true },
    code
  )
  expect(diagnostics).toMatchObject([
    {
      severity: 'error',
      message: expect.stringContaining('import broken.kcl'),
      origin: {
        path: '/model/broken.kcl',
        from: broken.indexOf('missingName'),
        to: broken.indexOf('missingName') + 11,
      },
    },
  ])
})

it('recognizes geometry displayed by an imported module without treating settings as a model', async () => {
  const settings = createTestKclExecutionSettings(() => createSettings())
  const hasGeometry = (part: string) =>
    snapshotHasModelGeometry(
      snapshot(
        '@settings(kclVersion = 3.0)\nimport "part.kcl" as component\ncomponent',
        {
          '/model/part.kcl': '@settings(kclVersion = 3.0)\n' + part,
        }
      ),
      Promise.resolve(wasm),
      settings.configuration.peek(),
      new AbortController().signal
    )
  await expect(hasGeometry('diameter = 20mm')).resolves.toBe(false)
  await expect(
    hasGeometry(`profile = sketch(on = XY) {
  perimeter = circle(start = [var 10mm, var 0mm], center = [var 0mm, var 0mm])
}
body = extrude(region(segments = [profile.perimeter]), length = 5mm)
`)
  ).resolves.toBe(true)
})

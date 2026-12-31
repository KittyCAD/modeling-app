import { computed, signal } from '@preact/signals-core'
import { emptyExecState } from '@src/lang/wasm'
import { authService } from '@src/lib/auth/registry/contract'
import type { BindGeometry } from '@src/lib/kcl/execution/geometry'
import { kclGeometryService } from '@src/lib/kcl/registry/contract'
import { kclGeometryExtension } from '@src/lib/kcl/registry/geometry'
import { kclExecutionSettingsService } from '@src/lib/kcl/scene/executionSettingsContract'
import { createTestKclExecutionSettings } from '@src/lib/kcl/scene/executionSettingsTestUtils'
import type { KclSceneResource } from '@src/lib/kcl/scene/open'
import { createTestAuth, createTestSettings } from '@src/lib/kcl/testFixtures'
import { settingsService } from '@src/registry/contracts/settings'
import { provideWasmPromise } from '@src/registry/contracts/wasm'
import { factory, provide, Registry } from 'plankton'
import { expect, it, onTestFinished, vi } from 'vitest'

const { open, execute, dispose } = vi.hoisted(() => ({
  open: vi.fn(),
  execute: vi.fn(),
  dispose: vi.fn(),
}))
vi.mock('@src/lib/kcl/scene/open', () => ({ openKclGeometryExecution: open }))
vi.mock('@src/lib/kcl/execution/nativeInputs', () => ({
  readKclVersion: async () => '3.0',
}))

async function setup() {
  const registry = new Registry()
  onTestFinished(() => registry.dispose())
  const settings = createTestSettings()
  const token = signal('first')
  const executeRevision = signal('mm')
  const lifetime = new AbortController()
  const exportModel = vi.fn()
  const send = vi.fn(async ({ cmd }) => ({
    success: true,
    resp: {
      type: 'modeling',
      data: {
        modeling_response: {
          type: cmd.type,
          data:
            cmd.type === 'scene_get_entity_ids'
              ? { entity_ids: [['body']] }
              : { body_type: 'solid' },
        },
      },
    },
  }))
  open.mockReset().mockResolvedValue({
    send,
    dispose: dispose.mockReset(),
    isConnected: () => true,
    runtime: { execute: execute.mockReset(), exportModel },
  })
  let bind!: BindGeometry
  await registry.configure([
    factory({
      key: 'geometry-test-consumer',
      dependencies: { geometry: kclGeometryExtension },
      create: ({ geometry }) => {
        bind = geometry
        return { items: [] }
      },
    }),
    provide(settingsService, settings),
    provide(authService, createTestAuth(token)),
    provideWasmPromise(() => new Promise(() => {})),
    provide(kclExecutionSettingsService, {
      ...createTestKclExecutionSettings(() => settings.current.peek()),
      executeRevision,
    }),
    kclGeometryExtension,
  ])
  const service = registry.required(kclGeometryService)
  const files = new Map([
    ['main.kcl', new Uint8Array([1])],
    ['helper.kcl', new Uint8Array([2])],
  ])
  return {
    token,
    executeRevision,
    files,
    bind,
    send,
    lifetime,
    exportModel,
    exportGlb: (src = 'main.kcl') => {
      if (!service.exportGlb) {
        throw new Error('Expected geometry export support')
      }
      return service.exportGlb({ src, files }, lifetime.signal)
    },
    inspect: (src = 'main.kcl') =>
      service.inspect({ src, files }, lifetime.signal),
  }
}

it('reuses identical inputs and rechecks changes to imports, entry, units and credentials', async () => {
  const { inspect, token, executeRevision, files } = await setup()
  expect(await inspect()).toBe('solid')
  files.set('main.kcl', new Uint8Array([1]))
  expect(await inspect()).toBe('solid')
  expect(open).toHaveBeenCalledOnce()
  files.get('helper.kcl')?.fill(3)
  await inspect()
  await inspect('helper.kcl')
  executeRevision.value = 'in'
  await inspect('helper.kcl')
  token.value = 'next'
  await inspect('helper.kcl')
  expect(open).toHaveBeenCalledTimes(5)
  expect(dispose).toHaveBeenCalledTimes(5)
})

it('disposes late engine work when credentials change and never reuses it', async () => {
  const { inspect, token } = await setup()
  const pending = Promise.withResolvers<undefined>()
  execute.mockReturnValueOnce(pending.promise)
  const result = inspect()
  await vi.waitFor(() => expect(execute).toHaveBeenCalledOnce())
  token.value = 'next'
  pending.resolve(undefined)
  await expect(result).rejects.toMatchObject({ name: 'AbortError' })
  expect(dispose).toHaveBeenCalledOnce()
  expect(await inspect()).toBe('solid')
  expect(open).toHaveBeenCalledTimes(2)
})

it('honors cancellation even when an identical result is available', async () => {
  const { inspect, lifetime } = await setup()
  expect(await inspect()).toBe('solid')
  lifetime.abort()
  await expect(inspect()).rejects.toMatchObject({ name: 'AbortError' })
  expect(open).toHaveBeenCalledOnce()
})

function view(
  { files, bind, send, lifetime }: Awaited<ReturnType<typeof setup>>,
  mode: 'interactive' | 'read-only' | 'live'
) {
  const result = emptyExecState()
  const state = signal(result)
  const scene = signal<KclSceneResource | undefined>({
    presentation: 'local',
    isConnected: () => true,
    commands: { sendSceneCommand: send },
    runtime: {
      executionRevision: signal(1),
      state,
      executing: signal(false),
      failed: signal(false),
    },
  } as unknown as KclSceneResource)
  const execute = vi.fn(async () => ({ result }))
  const session = bind(
    {
      execute,
      dispose: () => {
        scene.value = undefined
      },
      resource: scene,
    },
    mode
  )
  onTestFinished(session.dispose)
  return {
    execute,
    scene,
    state,
    result,
    runtimeFor: session.runtimeFor,
    run: () => session.execute({ src: 'main.kcl', files }, lifetime.signal),
  }
}

it('shares Modeling with Drawings and inspection while a second viewport runs independently', async () => {
  const context = await setup()
  const model = view(context, 'interactive')
  const drawing = view(context, 'read-only')
  const other = view(context, 'interactive')
  const [first, shared] = await Promise.all([model.run(), drawing.run()])
  expect(first).toEqual({ result: model.result })
  expect(shared).toHaveProperty('result', model.result)
  expect(drawing.execute).not.toHaveBeenCalled()
  expect(await context.inspect()).toBe('solid')
  expect(open).not.toHaveBeenCalled()
  await other.run()
  expect(other.execute).toHaveBeenCalledOnce()
  expect(model.execute).toHaveBeenCalledOnce()
})

it('falls back to a detached run if the borrowed scene closes during an inspection', async () => {
  const context = await setup()
  const model = view(context, 'interactive')
  await model.run()
  context.send.mockImplementationOnce(async () => {
    model.scene.value = undefined
    return {
      success: true,
      resp: {
        type: 'modeling',
        data: {
          modeling_response: {
            type: 'scene_get_entity_ids',
            data: { entity_ids: [[]] },
          },
        },
      },
    }
  })
  expect(await context.inspect()).toBe('solid')
  expect(open).toHaveBeenCalledOnce()
  expect(dispose).toHaveBeenCalledOnce()
})

it('serves Drawings from a matching detached evaluation with no viewport', async () => {
  const context = await setup()
  const result = emptyExecState()
  execute.mockResolvedValueOnce(result)
  await context.inspect()
  const drawing = view(context, 'read-only')
  expect(await drawing.run()).toEqual({ result })
  expect(drawing.execute).not.toHaveBeenCalled()
  context.files.get('helper.kcl')?.fill(7)
  await drawing.run()
  expect(drawing.execute).toHaveBeenCalledOnce()
})

it('shares a Drawings-only execution with another reader and inspection', async () => {
  const context = await setup()
  const first = view(context, 'read-only')
  const second = view(context, 'read-only')
  const [a, b] = await Promise.all([first.run(), second.run()])
  expect(a).toEqual(b)
  expect(first.execute).toHaveBeenCalledOnce()
  expect(second.execute).not.toHaveBeenCalled()
  expect(await context.inspect()).toBe('solid')
  expect(open).not.toHaveBeenCalled()
})

it('does not borrow a scene after its native model has changed', async () => {
  const context = await setup()
  const model = view(context, 'interactive')
  await model.run()
  model.state.value = emptyExecState()
  expect(await context.inspect()).toBe('solid')
  expect(open).toHaveBeenCalledOnce()
})

it('exports the captured files on a separate connection even with a matching Modeling view', async () => {
  const context = await setup()
  const model = view(context, 'interactive')
  await model.run()
  const bytes = new Uint8Array([1, 2, 3])
  context.exportModel.mockResolvedValueOnce([
    { name: 'other.bin', contents: new Uint8Array() },
    { name: 'model.glb', contents: bytes },
  ])
  const exportResult = context.exportGlb()
  context.files.get('helper.kcl')?.fill(9)
  expect(await exportResult).toBe(bytes)
  expect(open).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ token: 'first', kclVersion: '3.0' })
  )
  expect(execute).toHaveBeenCalledExactlyOnceWith({
    src: 'main.kcl',
    files: new Map([
      ['main.kcl', new Uint8Array([1])],
      ['helper.kcl', new Uint8Array([2])],
    ]),
  })
  expect(context.exportModel).toHaveBeenCalledExactlyOnceWith(
    {
      type: 'gltf',
      storage: 'binary',
      presentation: 'compact',
      tessellation: { mode: 'visual' },
      extras: ['geometry_uuids', 'sketches', 'regions'],
    },
    { includeNamedViewGeometry: false }
  )
  expect(model.execute).toHaveBeenCalledOnce()
  expect(dispose).toHaveBeenCalledOnce()
})

it('rejects missing inputs and canceled requests before acquiring an engine', async () => {
  const { exportGlb, lifetime } = await setup()
  await expect(exportGlb('gone.kcl')).rejects.toThrow(/entrypoint/)
  lifetime.abort()
  await expect(exportGlb()).rejects.toMatchObject({ name: 'AbortError' })
  expect(open).not.toHaveBeenCalled()
})

it('drops late GLBs after a credential change and releases the old connection', async () => {
  const { exportGlb, exportModel, token } = await setup()
  const pending =
    Promise.withResolvers<{ name: string; contents: Uint8Array }[]>()
  exportModel.mockReturnValueOnce(pending.promise)
  const result = exportGlb()
  await vi.waitFor(() => expect(exportModel).toHaveBeenCalledOnce())
  token.value = 'next'
  pending.resolve([{ name: 'model.glb', contents: new Uint8Array([1]) }])
  await expect(result).rejects.toMatchObject({ name: 'AbortError' })
  expect(dispose).toHaveBeenCalledOnce()
})

it('skips export when the caller leaves during execution', async () => {
  const { exportGlb, exportModel, lifetime } = await setup()
  execute.mockImplementationOnce(async () => lifetime.abort())
  await expect(exportGlb()).rejects.toMatchObject({ name: 'AbortError' })
  expect(exportModel).not.toHaveBeenCalled()
  expect(dispose).toHaveBeenCalledOnce()
})

it('releases a detached model after execution failure or missing GLB', async () => {
  const { exportGlb, exportModel } = await setup()
  execute.mockRejectedValueOnce(new Error('Bad sketch'))
  await expect(exportGlb()).rejects.toThrow('Bad sketch')
  expect(exportModel).not.toHaveBeenCalled()
  exportModel.mockResolvedValueOnce([])
  await expect(exportGlb()).rejects.toThrow(/no GLB/)
  expect(dispose).toHaveBeenCalledTimes(2)
})

it('only exports from the live owner of the requested solid IDs', async () => {
  const context = await setup()
  const model = view(context, 'interactive')
  const consumer = view(context, 'live')
  await model.run()
  expect(await consumer.run()).toEqual({ result: model.result })
  expect(consumer.execute).not.toHaveBeenCalled()
  const borrowed = computed(() => consumer.runtimeFor(model.result))
  expect(borrowed.value).toBe(model.scene.peek()?.runtime)
  model.scene.value = undefined
  expect(borrowed.value).toBeUndefined()
  expect(await consumer.run()).toEqual({ result: consumer.result })
  expect(consumer.runtimeFor(consumer.result)).toBe(
    consumer.scene.peek()?.runtime
  )
  consumer.state.value = emptyExecState()
  expect(consumer.runtimeFor(consumer.result)).toBeUndefined()
})

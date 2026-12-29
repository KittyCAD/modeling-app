import type { UserResponse } from '@kittycad/lib'
import { computed, type ReadonlySignal, signal } from '@preact/signals-core'
import { emptyExecState } from '@src/lang/wasm'
import { authService } from '@src/lib/auth/registry/contract'
import type { BindGeometry } from '@src/lib/kcl/execution/geometry'
import type { PreviewCache } from '@src/lib/kcl/previews/cache'
import { kclGeometryService } from '@src/lib/kcl/registry/contract'
import {
  kclGeometryExtension,
  kclPreviewCache,
} from '@src/lib/kcl/registry/geometry'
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
    runtime: { execute: execute.mockReset() },
  })
  const user = signal<UserResponse>()
  const isLoggedIn = signal(true)
  let previews!: ReadonlySignal<PreviewCache | undefined>
  let bind!: BindGeometry
  await registry.configure([
    factory({
      key: 'geometry-test-consumer',
      dependencies: { geometry: kclGeometryExtension, cache: kclPreviewCache },
      create: ({ geometry, cache }) => {
        previews = cache
        bind = geometry
        return { items: [] }
      },
    }),
    provide(settingsService, settings),
    provide(authService, { ...createTestAuth(token), user, isLoggedIn }),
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
    registry,
    isLoggedIn,
    user,
    previews,
    token,
    executeRevision,
    files,
    bind,
    send,
    lifetime,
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

it('retires the preview cache on account changes and when Plankton removes its last consumer', async () => {
  const { registry, isLoggedIn, user, previews, token } = await setup()
  expect(previews.value).toBeUndefined()
  user.value = {
    id: 'alice',
    first_name: 'Alice',
    last_name: 'Test',
    email: 'alice@example.org',
    image: '',
    created_at: '',
    updated_at: '',
    allow_pay_as_you_go: true,
    github: 'alice',
  }
  const first = previews.value
  expect(first).toBeDefined()
  token.value = 'refreshed'
  expect(previews.value).toBe(first)
  user.value = { ...user.value, id: 'bob' }
  expect(previews.value).not.toBe(first)
  const source = { src: 'main.kcl', files: new Map(), revision: 'mm' }
  const signal = new AbortController().signal
  const capture = vi.fn(async () => new Uint8Array([1]))
  await expect(first?.image(source, signal, capture)).rejects.toMatchObject({
    name: 'AbortError',
  })
  isLoggedIn.value = false
  expect(previews.value).toBeUndefined()
  isLoggedIn.value = true
  const second = previews.value
  await registry.configure([])
  await expect(second?.image(source, signal, capture)).rejects.toMatchObject({
    name: 'AbortError',
  })
  expect(capture).not.toHaveBeenCalled()
})

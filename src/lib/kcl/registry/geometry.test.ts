import { signal } from '@preact/signals-core'
import { Registry, provide } from 'plankton'
import { it, expect, vi, onTestFinished } from 'vitest'
import { kclGeometryService } from '@src/lib/kcl/registry/contract'
import { kclGeometryExtension } from '@src/lib/kcl/registry/geometry'
import { kclExecutionSettingsService } from '@src/lib/kcl/scene/executionSettingsContract'
import { createTestKclExecutionSettings } from '@src/lib/kcl/scene/executionSettingsTestUtils'
import { createTestSettings } from '@src/lib/kcl/testFixtures'
import { provideWasmPromise } from '@src/registry/contracts/wasm'
import { settingsService } from '@src/registry/contracts/settings'
import {
  authService,
  type AuthRegistryService,
} from '@src/lib/auth/registry/contract'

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
  await registry.configure([
    provide(settingsService, settings),
    provide(authService, { token } as AuthRegistryService),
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

import { signal } from '@preact/signals-core'
import {
  type AuthRegistryService,
  authService,
} from '@src/lib/auth/registry/contract'
import localModelingExtension from '@src/lib/localModeling/registry'
import { miniModelService } from '@src/lib/localModeling/registry/contract'
import { provide, Registry } from 'plankton'
import { afterEach, expect, test, vi } from 'vitest'

const preload = vi.hoisted(() => vi.fn().mockResolvedValue(undefined))
const dispose = vi.hoisted(() => vi.fn().mockResolvedValue(undefined))

vi.mock('@src/lib/localModeling/model', () => ({
  createLocalModelingModel: () => ({
    readiness: signal({ status: 'idle' }),
    preload,
    dispose,
    withModel: vi.fn(),
  }),
}))

const originalElectron = window.electron
afterEach(() => {
  window.electron = originalElectron
  vi.unstubAllEnvs()
  preload.mockClear()
  dispose.mockClear()
})

test('preloads after sign-in and releases the model on sign-out and removal', async () => {
  window.electron = {} as NonNullable<typeof window.electron>
  const registry = new Registry()
  const loggedIn = signal(false)
  const user = signal({ id: 'test-user' })
  await registry.configure([
    localModelingExtension,
    provide(authService, {
      isLoggedIn: loggedIn,
      user,
    } as unknown as AuthRegistryService),
  ])
  try {
    expect(registry.optional(miniModelService)).toMatchObject({
      readiness: expect.any(Object),
      preload: expect.any(Function),
      dispose: expect.any(Function),
    })
    expect(preload).not.toHaveBeenCalled()
    loggedIn.value = true
    await vi.waitFor(() => expect(preload).toHaveBeenCalledTimes(1))
    loggedIn.value = false
    await vi.waitFor(() => expect(dispose).toHaveBeenCalledTimes(1))
    loggedIn.value = true
    await vi.waitFor(() => expect(preload).toHaveBeenCalledTimes(2))
  } finally {
    await registry.dispose()
  }
  expect(dispose).toHaveBeenCalledTimes(2)
})

test('preloads in production when a same-origin model asset is configured', async () => {
  window.electron = undefined
  vi.stubEnv('VERCEL_ENV', 'production')
  vi.stubEnv('VITE_LOCAL_MODEL_ASSET_PATH', '/mini-models')
  vi.stubEnv('VITE_LOCAL_MINI_ENABLED', 'true')
  const registry = new Registry()
  await registry.configure([
    localModelingExtension,
    provide(authService, {
      isLoggedIn: signal(true),
      user: signal({ id: 'test-user' }),
    } as unknown as AuthRegistryService),
  ])
  try {
    await vi.waitFor(() => expect(preload).toHaveBeenCalledTimes(1))
  } finally {
    await registry.dispose()
  }
  expect(dispose).toHaveBeenCalledTimes(1)
})

test('does not preload an installed production model before rollout', async () => {
  window.electron = {} as NonNullable<typeof window.electron>
  vi.stubEnv('MODE', 'production')
  const registry = new Registry()
  await registry.configure([
    localModelingExtension,
    provide(authService, {
      isLoggedIn: signal(true),
      user: signal({ id: 'test-user' }),
    } as unknown as AuthRegistryService),
  ])
  await registry.dispose()
  expect(preload).not.toHaveBeenCalled()
  expect(dispose).not.toHaveBeenCalled()
})

test('releases one account before preloading Mini for another', async () => {
  window.electron = {} as NonNullable<typeof window.electron>
  const user = signal({ id: 'alice' })
  const release = Promise.withResolvers<undefined>()
  dispose.mockImplementationOnce(() => release.promise)
  const registry = new Registry()
  await registry.configure([
    localModelingExtension,
    provide(authService, {
      isLoggedIn: signal(true),
      user,
    } as unknown as AuthRegistryService),
  ])
  try {
    await vi.waitFor(() => expect(preload).toHaveBeenCalledTimes(1))
    user.value = { id: 'bob' }
    await vi.waitFor(() => expect(dispose).toHaveBeenCalledTimes(1))
    expect(preload).toHaveBeenCalledTimes(1)
    release.resolve(undefined)
    await vi.waitFor(() => expect(preload).toHaveBeenCalledTimes(2))
  } finally {
    release.resolve(undefined)
    await registry.dispose()
  }
  expect(dispose).toHaveBeenCalledTimes(2)
})

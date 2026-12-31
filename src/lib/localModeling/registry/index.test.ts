import { signal } from '@preact/signals-core'
import { provide, Registry } from 'plankton'
import { afterEach, expect, test, vi } from 'vitest'
import {
  authService,
  type AuthRegistryService,
} from '@src/lib/auth/registry/contract'
import localModelingExtension from '@src/lib/localModeling/registry'

const preload = vi.hoisted(() => vi.fn().mockResolvedValue(undefined))
const dispose = vi.hoisted(() => vi.fn().mockResolvedValue(undefined))

vi.mock('@src/lib/localModeling/model', () => ({
  preloadLocalModelingModel: preload,
  disposeLocalModelingModel: dispose,
}))

const originalElectron = window.electron
afterEach(() => {
  window.electron = originalElectron
  preload.mockClear()
  dispose.mockClear()
})

test('preloads after sign-in and releases the model on sign-out and removal', async () => {
  window.electron = {} as NonNullable<typeof window.electron>
  const registry = new Registry()
  const loggedIn = signal(false)
  await registry.configure([
    localModelingExtension,
    provide(authService, {
      isLoggedIn: loggedIn,
    } as unknown as AuthRegistryService),
  ])
  try {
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

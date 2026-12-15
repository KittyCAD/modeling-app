import { launchApp } from '@src/launchApp'
import { afterEach, expect, test, vi } from 'vitest'

const authMock = vi.hoisted(() => {
  let loggedIn = false
  const listeners = new Set<(value: boolean) => void>()
  return {
    isLoggedIn: {
      peek: () => loggedIn,
      subscribe: (listener: (value: boolean) => void) => {
        listeners.add(listener)
        listener(loggedIn)
        return () => listeners.delete(listener)
      },
    },
    setLoggedIn: (value: boolean) => {
      loggedIn = value
      for (const listener of listeners) listener(value)
    },
    reset: () => {
      loggedIn = false
      listeners.clear()
    },
  }
})
const preloadMini = vi.hoisted(() => vi.fn().mockResolvedValue(undefined))

vi.mock('@src/AppState', () => ({ AppStreamProvider: () => null }))
vi.mock('@src/Router', () => ({ Router: () => null }))
vi.mock('@src/components/AppToaster', () => ({ AppToaster: () => null }))
vi.mock('@src/lib/boot', () => ({
  AppContext: { Provider: () => null },
  app: {
    auth: { isLoggedIn: authMock.isLoggedIn },
    singletons: { kclManager: { wasmInstancePromise: new Promise(() => {}) } },
  },
}))
vi.mock('@src/lib/localModeling/command', () => ({
  preloadLocalModelingCommand: preloadMini,
}))
vi.mock('@src/lib/commandBarConfigs/applicationCommandConfig', () => ({
  createApplicationCommands: vi.fn(),
}))
vi.mock('@src/lib/clientErrors', () => ({
  initializeClientErrorReporting: vi.fn(),
}))
vi.mock('@src/lib/exceptions', () => ({
  initializeWindowExceptionHandler: vi.fn(),
}))
vi.mock('@src/lib/electronLifecycleClientReporting', () => ({
  initializeElectronLifecycleClientReporting: vi.fn(),
}))

const original = Object.getOwnPropertyDescriptors(Node.prototype)
afterEach(() => {
  Object.defineProperties(Node.prototype, original)
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  authMock.reset()
  preloadMini.mockClear()
})

test('web startup tolerates text moved by a browser translator', () => {
  vi.stubGlobal('electron', undefined)
  launchApp({ render: vi.fn(), unmount: vi.fn() })
  const parent = document.createElement('div')
  const movedText = document.createTextNode('Translated')
  document.createElement('span').appendChild(movedText)
  vi.spyOn(console, 'error').mockImplementation(() => {})
  expect(parent.removeChild(movedText)).toBe(movedText)
  const replacement = document.createTextNode('Updated')
  expect(parent.insertBefore(replacement, movedText)).toBe(replacement)
  expect(parent.childNodes).toHaveLength(0)
})

test('desktop startup preserves the native DOM methods', () => {
  vi.stubGlobal('electron', {
    onUpdateChecking: vi.fn(),
    onUpdateNotAvailable: vi.fn(),
    onUpdateDownloadStart: vi.fn(),
    onUpdateDownloadProgress: vi.fn(),
    onUpdateError: vi.fn(),
    onUpdateDownloaded: vi.fn(),
  })
  launchApp({ render: vi.fn(), unmount: vi.fn() })
  expect(
    Object.getOwnPropertyDescriptor(Node.prototype, 'removeChild')
  ).toEqual(original.removeChild)
  expect(
    Object.getOwnPropertyDescriptor(Node.prototype, 'insertBefore')
  ).toEqual(original.insertBefore)
})

test('preloads the mini model after sign-in, before the first prompt', async () => {
  vi.stubGlobal('electron', {
    onUpdateChecking: vi.fn(),
    onUpdateNotAvailable: vi.fn(),
    onUpdateDownloadStart: vi.fn(),
    onUpdateDownloadProgress: vi.fn(),
    onUpdateError: vi.fn(),
    onUpdateDownloaded: vi.fn(),
  })
  launchApp({ render: vi.fn(), unmount: vi.fn() })
  expect(preloadMini).not.toHaveBeenCalled()

  authMock.setLoggedIn(true)
  await vi.waitFor(() => expect(preloadMini).toHaveBeenCalledOnce())
  authMock.setLoggedIn(false)
  authMock.setLoggedIn(true)
  expect(preloadMini).toHaveBeenCalledOnce()
})

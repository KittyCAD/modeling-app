import { launchApp } from '@src/launchApp'
import { afterEach, expect, test, vi } from 'vitest'

vi.mock('@src/AppState', () => ({ AppStreamProvider: () => null }))
vi.mock('@src/Router', () => ({ Router: () => null }))
vi.mock('@src/components/AppToaster', () => ({ AppToaster: () => null }))
vi.mock('@src/lib/boot', () => ({
  AppContext: { Provider: () => null },
  app: {
    auth: { isLoggedIn: false },
    singletons: { kclManager: { wasmInstancePromise: new Promise(() => {}) } },
  },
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

import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ BrowserWindow: vi.fn() }))
vi.mock('@src/lib/manufacturing/verificationConfig', () => ({
  verificationURL: () => 'https://verification.invalid/',
}))

import { BrowserWindow } from 'electron'
import { registerCardVerification } from '@src/lib/manufacturing/cardVerificationWindow'

beforeEach(() => {
  vi.mocked(BrowserWindow).mockClear()
})

afterEach(() => vi.useRealTimers())

function setup() {
  const url = 'https://verification.invalid/'
  const studioURL = 'file:///studio/index.html'
  const studio = Object.assign(new EventEmitter(), {
    mainFrame: { url: `${studioURL}#/project` },
    ipc: Object.assign(new EventEmitter(), { handle: vi.fn() }),
  })
  const parent = { webContents: studio } as unknown as BrowserWindow
  registerCardVerification(parent, studioURL)
  const page = Object.assign(new EventEmitter(), {
    mainFrame: { url },
    ipc: new EventEmitter(),
    session: Object.assign(new EventEmitter(), {
      setPermissionRequestHandler: vi.fn(),
      setPermissionCheckHandler: vi.fn(),
    }),
    setWindowOpenHandler: vi.fn(),
  })
  const child = Object.assign(new EventEmitter(), {
    webContents: page,
    removeMenu: vi.fn(),
    loadURL: vi.fn().mockResolvedValue(undefined),
    isDestroyed: () => false,
    destroy: vi.fn(),
  })
  vi.mocked(BrowserWindow).mockImplementation(function () {
    return child as unknown as BrowserWindow
  })
  const invoke = studio.ipc.handle.mock.calls[0][1]
  const verify = (senderFrame = studio.mainFrame) =>
    invoke({ senderFrame }, 'fixture', 'development')
  return { parent, studio, verify, child, page, url }
}

it('only gives the configured main frame one secret in a sandboxed modal', async () => {
  const { parent, studio, verify, child, page, url } = setup()
  expect(await verify({ ...studio.mainFrame })).toBe(false)
  expect(BrowserWindow).not.toHaveBeenCalled()
  const result = verify()
  expect(await verify()).toBe(false)
  expect(BrowserWindow).toHaveBeenCalledWith(
    expect.objectContaining({
      parent,
      modal: true,
      webPreferences: expect.objectContaining({
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        partition: expect.stringMatching(/^factory-card-/),
        preload: expect.stringMatching(/cardVerificationPreload\.cjs$/),
      }),
    })
  )
  expect(child.loadURL).toHaveBeenCalledWith(url)
  const sender = { senderFrame: page.mainFrame, reply: vi.fn() }
  page.ipc.emit('factory-card-ready', sender)
  page.ipc.emit('factory-card-ready', sender)
  expect(sender.reply).toHaveBeenCalledExactlyOnceWith(
    'factory-card-secret',
    'fixture'
  )
  page.ipc.emit('factory-card-result', sender, true)
  expect(await result).toBe(true)
  expect(child.destroy).toHaveBeenCalledOnce()
})

it('withholds the secret if the main frame leaves the configured page', async () => {
  const { verify, page } = setup()
  const result = verify()
  page.mainFrame.url += 'another-path'
  const reply = vi.fn()
  page.ipc.emit('factory-card-ready', { senderFrame: page.mainFrame, reply })
  expect(await result).toBe(false)
  expect(reply).not.toHaveBeenCalled()
})

it('disposes on account cancellation or timeout, allowing a fresh attempt', async () => {
  vi.useFakeTimers()
  const { verify, child, studio } = setup()
  const result = verify()
  studio.ipc.emit('cancelFactoryCardVerification', {
    senderFrame: studio.mainFrame,
  })
  expect(await result).toBe(false)
  expect(child.destroy).toHaveBeenCalledOnce()
  const retry = verify()
  vi.runAllTimers()
  expect(await retry).toBe(false)
  expect(child.destroy).toHaveBeenCalledTimes(2)
})

it('rejects a successful result from a different frame at the same URL', async () => {
  const { verify, page } = setup()
  const result = verify()
  page.ipc.emit('factory-card-ready', {
    senderFrame: page.mainFrame,
    reply: vi.fn(),
  })
  page.ipc.emit(
    'factory-card-result',
    { senderFrame: { ...page.mainFrame } },
    true
  )
  expect(await result).toBe(false)
})

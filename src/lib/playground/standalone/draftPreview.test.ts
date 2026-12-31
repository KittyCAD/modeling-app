import {
  previewDraft,
  renderDraft,
} from '@src/lib/playground/standalone/draftPreview'
import { afterEach, expect, it, onTestFinished, vi } from 'vitest'

const create = vi.fn()
const listen = vi.fn()
const execute = vi.fn()
const destroy = vi.fn()
vi.mock('electron', () => ({
  BrowserWindow: class {
    constructor(options: unknown) {
      create(options)
    }
    webContents = {
      setAudioMuted: vi.fn(),
      setWindowOpenHandler: vi.fn(),
      on: listen,
      executeJavaScript: execute,
    }
    loadFile = vi.fn()
    isDestroyed = () => false
    destroy = destroy
  },
}))

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
  vi.resetAllMocks()
})

function start(boot: boolean, appearance?: Parameters<typeof renderDraft>[2]) {
  vi.useFakeTimers()
  const frame = document.createElement('iframe')
  const remove = vi.spyOn(frame, 'remove')
  vi.spyOn(document, 'querySelector').mockReturnValue(frame)
  const startWorld = vi.fn()
  Object.defineProperty(frame, 'contentWindow', {
    value: { postMessage: startWorld },
  })
  const channel = new MessageChannel()
  onTestFinished(() => {
    frame.remove()
    channel.port1.close()
    channel.port2.close()
  })
  vi.stubGlobal(
    'MessageChannel',
    class {
      port1 = channel.port1
      port2 = channel.port2
    }
  )
  const send = vi
    .spyOn(channel.port1, 'postMessage')
    .mockImplementation(() => {})
  const respond = (type: string, value?: unknown) =>
    channel.port1.onmessage?.(
      new MessageEvent('message', { data: { type, value, id: 1 } })
    )
  execute.mockImplementationOnce(() => renderDraft('game', boot, appearance))
  const result = previewDraft(
    'game',
    new AbortController().signal,
    '/test',
    boot ? 'boot' : undefined,
    appearance
  )
  return { startWorld, send, respond, result, remove }
}

it('requires a responsive frame after ready and skips image capture on boot', async () => {
  const { startWorld, send, respond, result, remove } = start(true)
  await vi.advanceTimersByTimeAsync(0)
  expect(create).toHaveBeenCalledWith(
    expect.objectContaining({ show: false, width: 512, height: 340 })
  )
  expect(startWorld.mock.calls[0][0]).toMatchObject({
    preview: false,
    boot: true,
  })
  respond('ready')
  respond('result', 'ok')
  expect(remove).not.toHaveBeenCalled()
  expect(send).not.toHaveBeenCalled()
  vi.advanceTimersByTime(100)
  expect(send).toHaveBeenCalledWith({ type: 'snapshot', id: 1 })
  respond('result', 'ok')
  await expect(result).resolves.toEqual([])
  expect(remove).toHaveBeenCalledOnce()
  expect(destroy).toHaveBeenCalledOnce()
})

it('reports first-tick faults even when ready fired first', async () => {
  const { respond, result, send, remove } = start(true)
  await vi.advanceTimersByTimeAsync(0)
  respond('ready')
  respond('fault', 'ReferenceError:\n  updateHud is not defined')
  await expect(result).rejects.toThrow(
    'Draft runtime error: ReferenceError: updateHud is not defined'
  )
  vi.advanceTimersByTime(100)
  expect(send).not.toHaveBeenCalled()
  expect(remove).toHaveBeenCalledOnce()
  expect(destroy).toHaveBeenCalledOnce()
})

it('previews Zookeeper wearing the current hairstyle', async () => {
  const appearance = { hairStyle: 'bob' } as const
  const { respond, result, startWorld } = start(false, appearance)
  await vi.advanceTimersByTimeAsync(0)
  expect(execute).toHaveBeenCalledWith(
    expect.stringContaining(JSON.stringify(appearance))
  )
  expect(startWorld.mock.calls[0][0].appearance).toEqual(appearance)
  expect(create).toHaveBeenCalledWith(
    expect.objectContaining({ show: false, width: 1024, height: 680 })
  )
  const images = ['data:image/png;base64,iVBORw0KGgo=']
  respond('ready')
  respond('preview', images)
  await expect(result).resolves.toEqual(images)
})

it('serializes boot and visual previews and skips canceled waiters', async () => {
  const first = Promise.withResolvers<string[]>()
  execute.mockReturnValueOnce(first.promise).mockResolvedValueOnce([])
  const active = new AbortController()
  const waiting = new AbortController()
  const boot = previewDraft('first', active.signal, '/test', 'boot')
  const cancel = previewDraft('second', waiting.signal, '/test')
  const preview = previewDraft('third', active.signal, '/test')
  waiting.abort()
  await expect(cancel).rejects.toBe(waiting.signal.reason)
  expect(create).toHaveBeenCalledOnce()
  expect(destroy).not.toHaveBeenCalled()
  first.resolve([])
  await Promise.all([boot, preview])
  expect(create).toHaveBeenCalledTimes(2)
  expect(destroy.mock.invocationCallOrder[0]).toBeLessThan(
    create.mock.invocationCallOrder[1]
  )
  expect(destroy).toHaveBeenCalledTimes(2)
})

it('releases the next preview immediately when the renderer dies', async () => {
  vi.useFakeTimers()
  execute.mockReturnValueOnce(new Promise(() => {})).mockResolvedValueOnce([])
  const { signal } = new AbortController()
  const crashed = previewDraft('broken', signal, '/test', 'boot')
  const next = previewDraft('fixed', signal, '/test', 'boot')
  await vi.advanceTimersByTimeAsync(0)
  const handler = listen.mock.calls.find(
    ([event]) => event === 'render-process-gone'
  )?.[1]
  handler()
  await expect(crashed).rejects.toThrow('renderer stopped')
  await expect(next).resolves.toEqual([])
  expect(destroy).toHaveBeenCalledTimes(2)
  expect(vi.getTimerCount()).toBe(0)
})

it('closes an unresponsive renderer on timeout or cancellation', async () => {
  vi.useFakeTimers()
  execute.mockImplementation(() => new Promise(() => {}))
  const controller = new AbortController()
  const timeout = previewDraft('game', controller.signal, '/test', 'boot')
  vi.advanceTimersByTime(25000)
  await expect(timeout).rejects.toThrow('timed out')
  const pending = previewDraft('game', controller.signal, '/test', 'boot')
  controller.abort()
  await expect(pending).rejects.toBe(controller.signal.reason)
  expect(destroy).toHaveBeenCalledTimes(2)
})

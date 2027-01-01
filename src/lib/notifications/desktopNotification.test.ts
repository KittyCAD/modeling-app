import { EventEmitter } from 'node:events'
import type { BrowserWindow } from 'electron'
import { expect, it, vi } from 'vitest'
import { showDesktopNotification } from '@src/lib/notifications/desktopNotification'

const show = vi.fn()
vi.mock('electron', () => ({
  Notification: class extends EventEmitter {
    static isSupported = () => true
    constructor(readonly options: unknown) {
      super()
    }
    show() {
      show(this)
    }
  },
}))

it('only alerts a background window and restores that window on click', () => {
  const restore = vi.fn()
  const focusWindow = vi.fn()
  const target = {
    isDestroyed: () => false,
    isFocused: vi.fn().mockReturnValueOnce(true).mockReturnValue(false),
    isMinimized: () => true,
    restore,
    show: focusWindow,
  } as unknown as BrowserWindow

  const message = { title: 'Export', body: 'Your export is ready.' }
  showDesktopNotification(target, message)
  showDesktopNotification(target, { title: 'Export', body: 42 })
  expect(show).not.toHaveBeenCalled()

  showDesktopNotification(target, { ...message, actions: [{ type: 'button' }] })
  expect(show).toHaveBeenCalledOnce()
  expect(show.mock.calls[0][0].options).toEqual(message)
  expect(focusWindow).not.toHaveBeenCalled()
  show.mock.calls[0][0].emit('click')
  expect(restore).toHaveBeenCalledOnce()
  expect(focusWindow).toHaveBeenCalledOnce()
})

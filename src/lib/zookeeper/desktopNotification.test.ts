import { EventEmitter } from 'node:events'
import type { BrowserWindow } from 'electron'
import { expect, it, vi } from 'vitest'
import { showZookeeperNotification } from '@src/lib/zookeeper/desktopNotification'

const show = vi.fn()
vi.mock('electron', () => ({
  Notification: class extends EventEmitter {
    static isSupported = () => true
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

  showZookeeperNotification(target, 'complete')
  showZookeeperNotification(target, 'untrusted message')
  expect(show).not.toHaveBeenCalled()

  showZookeeperNotification(target, 'complete')
  expect(show).toHaveBeenCalledOnce()
  expect(focusWindow).not.toHaveBeenCalled()
  show.mock.calls[0][0].emit('click')
  expect(restore).toHaveBeenCalledOnce()
  expect(focusWindow).toHaveBeenCalledOnce()
})

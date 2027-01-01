import { type BrowserWindow, Notification } from 'electron'
import { isRecord } from '@src/lib/utils'

export function showDesktopNotification(
  target: BrowserWindow | null,
  message: unknown
) {
  if (
    !target ||
    target.isDestroyed() ||
    target.isFocused() ||
    !Notification.isSupported() ||
    !isRecord(message)
  )
    return

  const { title, body } = message
  if (
    typeof title !== 'string' ||
    !title.trim() ||
    typeof body !== 'string' ||
    !body.trim()
  )
    return

  const notification = new Notification({ title, body })
  notification.once('click', () => {
    if (target.isDestroyed()) return
    if (target.isMinimized()) target.restore()
    target.show()
  })
  notification.show()
}

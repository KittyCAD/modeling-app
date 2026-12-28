import { type BrowserWindow, Notification } from 'electron'

export function showZookeeperNotification(
  target: BrowserWindow | null,
  result: unknown
) {
  if (
    !target ||
    target.isDestroyed() ||
    target.isFocused() ||
    !Notification.isSupported()
  )
    return

  if (result !== 'complete' && result !== 'question' && result !== 'error')
    return

  const notification = new Notification({
    title: 'Zookeeper',
    body: {
      complete: 'Your prompt is complete.',
      question: 'Zookeeper has a question for you.',
      error: 'Your prompt failed. Open the chat for details.',
    }[result],
  })
  notification.once('click', () => {
    if (target.isDestroyed()) return
    if (target.isMinimized()) target.restore()
    target.show()
  })
  notification.show()
}

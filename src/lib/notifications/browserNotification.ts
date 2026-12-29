import { signal } from '@preact/signals-core'
import { isMobile } from '@src/lib/isMobile'
import type { NotificationPreview } from '@src/lib/notifications/registry/contract'
import { reportRejection } from '@src/lib/trap'

function browserNotificationPermission() {
  if (
    !globalThis.window?.isSecureContext ||
    window.electron ||
    window.top !== window ||
    isMobile() ||
    typeof window.Notification?.requestPermission !== 'function'
  )
    return
  return Notification.permission
}

const requestingPermission = signal(false)

export function canRequestBrowserAlerts() {
  return (
    !requestingPermission.value && browserNotificationPermission() === 'default'
  )
}

export async function requestBrowserAlerts() {
  if (!canRequestBrowserAlerts()) return
  requestingPermission.value = true
  try {
    await Notification.requestPermission()
  } catch (error) {
    reportRejection(error)
  } finally {
    requestingPermission.value = false
  }
}

export function showBrowserNotification({ title, body }: NotificationPreview) {
  if (browserNotificationPermission() !== 'granted' || document.hasFocus())
    return
  try {
    const notification = new Notification(title, { body })
    notification.onclick = () => {
      window.focus()
      notification.close()
    }
  } catch (error) {
    reportRejection(error)
  }
}

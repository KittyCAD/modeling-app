import { APP_NAME } from '@src/lib/constants'
import type {
  NotificationEntry,
  NotificationHistory,
} from '@src/lib/notifications/history'
import type {
  DesktopNotification,
  NotificationOptions,
  Notifications,
} from '@src/lib/notifications/registry/contract'

type Outcome = NotificationEntry['kind']
export interface Presenter {
  show(id: string, kind: Outcome | 'loading', message: string): void
  dismiss(id: string): void
}

/** Publish results directly, even when no React view is mounted. An operation
 * belongs to the account and environment where it began. */
export function createNotifications(
  presenter: Presenter,
  showDesktop?: (notification: DesktopNotification) => void
) {
  let history: NotificationHistory | undefined
  const pending = new Set<string>()
  let disposed = false
  function publish(
    kind: Outcome,
    message: string,
    options?: NotificationOptions,
    id: string = crypto.randomUUID()
  ) {
    if (disposed) return
    history?.add({ kind, message, id, time: Date.now() })
    if (options?.toast !== false) presenter.show(id, kind, message)
    const desktop = options?.desktop
    if (desktop) {
      showDesktop?.(
        desktop === true ? { title: APP_NAME, body: message } : desktop
      )
    }
  }
  const notifications: Notifications = {
    info: (message, options) => publish('info', message, options),
    success: (message, options) => publish('success', message, options),
    error: (message, options) => publish('error', message, options),
    loading(message, { desktop } = {}) {
      const id: string = crypto.randomUUID()
      if (!disposed) {
        pending.add(id)
        presenter.show(id, 'loading', message)
      }
      function finish(kind: Outcome, text: string) {
        if (pending.delete(id)) publish(kind, text, { desktop }, id)
      }
      return {
        update(text) {
          if (pending.has(id)) presenter.show(id, 'loading', text)
        },
        success: (text) => finish('success', text),
        error: (text) => finish('error', text),
        dismiss() {
          if (pending.delete(id)) presenter.dismiss(id)
        },
      }
    },
  }
  function disconnect() {
    history = undefined
    for (const id of pending) presenter.dismiss(id)
    pending.clear()
  }
  return {
    notifications,
    connect(current: NotificationHistory | undefined) {
      history = current
      return disconnect
    },
    dispose() {
      disposed = true
      disconnect()
    },
  }
}

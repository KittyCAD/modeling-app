import type {
  NotificationEntry,
  NotificationHistory,
} from '@src/lib/notifications/history'
import type {
  NotificationOptions,
  Notifications,
} from '@src/lib/notifications/registry/contract'

type Outcome = NotificationEntry['kind']
export interface Presenter {
  show(
    id: string,
    kind: Outcome | 'loading',
    message: string,
    options?: NotificationOptions
  ): void
  dismiss(id: string): void
}

/** Publish results directly, even when no React view is mounted. An operation
 * belongs to the account and environment where it began. */
export function createNotifications(presenter: Presenter) {
  let history: NotificationHistory | undefined
  let scope = new AbortController()
  const pending = new Set<string>()
  let disposed = false
  function publish(
    kind: Outcome,
    message: string,
    options: NotificationOptions = {},
    id: string = crypto.randomUUID()
  ) {
    if (disposed) return
    history?.add({ kind, message, id, time: Date.now() })
    presenter.show(id, kind, message, options)
  }
  const notifications: Notifications = {
    get scopeSignal() {
      return scope.signal
    },
    info: (message, options) => publish('info', message, options),
    success: (message, options) => publish('success', message, options),
    error: (message, options) => publish('error', message, options),
    loading(message) {
      const id: string = crypto.randomUUID()
      if (!disposed) {
        pending.add(id)
        presenter.show(id, 'loading', message)
      }
      function finish(kind: Outcome, text: string) {
        if (pending.delete(id)) publish(kind, text, {}, id)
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
    scope.abort()
    for (const id of pending) presenter.dismiss(id)
    pending.clear()
  }
  return {
    notifications,
    connect(current: NotificationHistory | undefined) {
      if (scope.signal.aborted) scope = new AbortController()
      history = current
      return disconnect
    },
    dispose() {
      disposed = true
      disconnect()
    },
  }
}

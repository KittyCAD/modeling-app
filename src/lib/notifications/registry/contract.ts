import { service } from 'plankton'
import type { ReadonlySignal } from '@preact/signals-core'
import type {
  NotificationHistory,
  NotificationEntry,
} from '@src/lib/notifications/history'

/** One operation may report progress until it finishes or is dismissed. */
export interface Progress {
  update(message: string): void
  success(message: string): void
  error(message: string): void
  dismiss(): void
}

export interface DesktopNotification {
  title: string
  body: string
}

export interface Notifications {
  desktop(notification: DesktopNotification): void
  info(message: string): void
  success(message: string): void
  error(message: string): void
  loading(message: string): Progress
}

export const notificationsService = service<Notifications>('notifications')
/** Views may acknowledge or clear notifications without owning storage. */
export interface NotificationFeed {
  entries: ReadonlySignal<readonly NotificationEntry[]>
  unread: ReadonlySignal<number>
  temporary: ReadonlySignal<boolean>
  markRead(id?: string): void
  clear(): void
}
export const notificationHistoryService = service<
  ReadonlySignal<NotificationHistory>
>('notifications.history')

import { APP_NAME } from '@src/lib/constants'
import { showBrowserNotification } from '@src/lib/notifications/browserNotification'
import type { Presenter } from '@src/lib/notifications/notifications'
import { toastPresenter } from '@src/lib/notifications/toastPresenter'
import { reportRejection } from '@src/lib/trap'

export const notificationPresenter: Presenter = {
  show(id, kind, message, { toast = true, push } = {}) {
    if (toast) toastPresenter.show(id, kind, message)
    const electron = globalThis.window?.electron
    const target = electron ? push?.desktop : push?.browser
    if (!target) return
    const preview =
      target === true ? { title: APP_NAME, body: message } : target
    if (electron) {
      void electron.showDesktopNotification(preview).catch(reportRejection)
    } else {
      showBrowserNotification(preview)
    }
  },
  dismiss(id) {
    toastPresenter.dismiss(id)
  },
}

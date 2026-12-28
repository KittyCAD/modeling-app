import { APP_NAME } from '@src/lib/constants'
import type { Presenter } from '@src/lib/notifications/notifications'
import { toastPresenter } from '@src/lib/notifications/toastPresenter'
import { reportRejection } from '@src/lib/trap'

export const notificationPresenter: Presenter = {
  show(id, kind, message, { toast = true, push } = {}) {
    if (toast) toastPresenter.show(id, kind, message)
    const desktop = push?.desktop
    if (!desktop) return

    void globalThis.window?.electron
      ?.showDesktopNotification(
        desktop === true ? { title: APP_NAME, body: message } : desktop
      )
      .catch(reportRejection)
  },
  dismiss(id) {
    toastPresenter.dismiss(id)
  },
}

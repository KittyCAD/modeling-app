import { computed, effect } from '@preact/signals-core'
import { factory, provide } from 'plankton'
import { authService } from '@src/lib/auth/registry/contract'
import { runtimeService } from '@src/registry/contracts/runtime'
import { observeService } from '@src/registry/inputs'
import { createHistory } from '@src/lib/notifications/history'
import { createNotifications } from '@src/lib/notifications/notifications'
import { toastPresenter } from '@src/lib/notifications/toastPresenter'
import { reportRejection } from '@src/lib/trap'
import {
  notificationsService,
  notificationHistoryService,
} from '@src/lib/notifications/registry/contract'

export const notificationHistory = factory({
  dependencies: {
    auth: observeService(authService),
    runtime: observeService(runtimeService),
  },
  create: ({ auth, runtime }) => {
    const account = computed(() => {
      const session = auth.current.value
      return session?.isLoggedIn.value ? session.user.value?.id : undefined
    })
    const environment = computed(
      () => runtime.current.value?.current.value.environmentName
    )
    const apiOrigin = computed(() => {
      const url = runtime.current.value?.current.value.apiBaseUrl
      return url ? URL.parse(url)?.origin : undefined
    })
    const history = computed(() => {
      const userId = account.value
      const name = environment.value
      const origin = apiOrigin.value
      return createHistory(
        userId && name
          ? { userId, environment: name, apiOrigin: origin }
          : undefined
      )
    })
    return {
      start: () => effect(() => history.value.listen()),
      items: [provide(notificationHistoryService, history)],
    }
  },
})

export const notificationPublisher = factory({
  dependencies: { history: observeService(notificationHistoryService) },
  create: ({ history }) => {
    const publisher = createNotifications({
      ...toastPresenter,
      showDesktop(notification) {
        void globalThis.window?.electron
          ?.showDesktopNotification(notification)
          .catch(reportRejection)
      },
    })
    return {
      items: [provide(notificationsService, publisher.notifications)],
      start: () =>
        effect(() => publisher.connect(history.current.value?.value)),
      dispose: () => publisher.dispose(),
    }
  },
})

export default [notificationPublisher, notificationHistory]

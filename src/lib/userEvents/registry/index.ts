import { ApiError, type ApiEvent, events } from '@kittycad/lib'
import { effect, signal } from '@preact/signals-core'
import { normalizeApiSubdomainOverride } from '@src/env'
import { authService } from '@src/lib/auth/registry/contract'
import { createKCClient } from '@src/lib/kcClient'
import { reportRejection } from '@src/lib/trap'
import { userEventsService } from '@src/lib/userEvents/registry/contract'
import { subscribeToSet } from '@src/lib/utils'
import { runtimeService } from '@src/registry/contracts/runtime'
import { observeService } from '@src/registry/inputs'
import { factory, provide } from 'plankton'

export default factory({
  key: 'user-events',
  dependencies: {
    auth: observeService(authService),
    runtime: observeService(runtimeService),
  },
  create: ({ auth, runtime }) => {
    const ready = signal(false)
    const listeners = new Set<(event: ApiEvent) => void>()
    return {
      items: [
        provide(userEventsService, {
          ready,
          subscribe: (listener) => subscribeToSet(listeners, listener),
        }),
      ],
      start: () =>
        effect(() => {
          const session = auth.current.value
          const { apiBaseUrl, baseDomain } =
            runtime.current.value?.current.value ?? {}
          if (!session?.isLoggedIn.value || !apiBaseUrl || !baseDomain) return

          const url = URL.parse(apiBaseUrl)
          if (
            url?.protocol !== 'https:' ||
            !url.hostname.endsWith(`.${baseDomain.toLowerCase()}`) ||
            normalizeApiSubdomainOverride(url.hostname, baseDomain) instanceof
              Error
          )
            return

          const token = session.token.value
          const controller = new AbortController()
          const { signal } = controller
          const client = createKCClient(token, apiBaseUrl, {
            credentials: token ? 'omit' : 'include',
          })
          const setReady = (value: boolean) => {
            if (!signal.aborted) ready.value = value
          }
          void events
            .user_events({
              client,
              signal,
              onReady: () => setReady(true),
              onDisconnect: () => setReady(false),
              onEvent: (event) => {
                for (const listener of listeners) {
                  if (signal.aborted) break
                  try {
                    listener(event)
                  } catch (error) {
                    reportRejection(error)
                  }
                }
              },
            })
            .then(
              () => setReady(false),
              (error: unknown) => {
                if (signal.aborted) return
                ready.value = false
                if (error instanceof ApiError && error.status < 500) return
                reportRejection(error)
              }
            )
          return () => {
            controller.abort()
            ready.value = false
          }
        }),
    }
  },
})

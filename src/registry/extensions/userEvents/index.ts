import { effect, signal } from '@preact/signals-core'
import { reportRejection } from '@src/lib/trap'
import { connectUserEvents, type UserEvent } from '@src/lib/userEvents'
import { observations as authObservations } from '@src/registry/contracts/auth'
import { runtimeService } from '@src/registry/contracts/runtime'
import { userEventsService } from '@src/registry/contracts/userEvents'
import { observeService } from '@src/registry/inputs'
import { factory, provide } from 'plankton'

export default factory({
  key: 'user-events',
  dependencies: {
    auth: authObservations,
    runtime: observeService(runtimeService),
  },
  create: ({ auth, runtime }) => {
    const ready = signal(false)
    const listeners = new Set<(event: UserEvent) => void>()
    return {
      items: [
        provide(userEventsService, {
          ready,
          subscribe(listener) {
            listeners.add(listener)
            return () => {
              listeners.delete(listener)
            }
          },
        }),
      ],
      start: () =>
        effect(() => {
          const session = auth.authService.current.value
          const { apiBaseUrl: baseUrl, baseDomain } =
            runtime.current.value?.current.value ?? {}
          if (
            !session?.isLoggedIn.value ||
            !baseUrl ||
            !baseDomain ||
            !URL.canParse(baseUrl)
          )
            return
          const url = new URL(baseUrl)
          const domainSuffix = `.${baseDomain.toLowerCase()}`
          if (url.protocol !== 'https:' || !url.hostname.endsWith(domainSuffix))
            return
          const subdomain = url.hostname.slice(0, -domainSuffix.length)
          if (
            !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(subdomain) ||
            subdomain === 'api'
          )
            return
          return connectUserEvents({
            baseUrl,
            token: session.token.value,
            onReady: (value) => {
              ready.value = value
            },
            onEvent: (event) => {
              for (const listener of listeners) {
                try {
                  listener(event)
                } catch (error) {
                  reportRejection(error)
                }
              }
            },
          })
        }),
    }
  },
})

import type { ReadonlySignal } from '@preact/signals-core'
import type { UserEvent } from '@src/lib/userEvents'
import { contract, service } from 'plankton'

export type UserEventsService = {
  ready: ReadonlySignal<boolean>
  subscribe: (listener: (event: UserEvent) => void) => () => void
}

export const { userEventsService } = contract({
  userEventsService: service<UserEventsService>('user-events.service'),
})

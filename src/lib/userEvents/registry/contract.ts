import type { ApiEvent } from '@kittycad/lib'
import type { ReadonlySignal } from '@preact/signals-core'
import { service } from 'plankton'

/** Live events for the authenticated API session. */
export interface UserEvents {
  readonly ready: ReadonlySignal<boolean>
  subscribe: (listener: (event: ApiEvent) => void) => () => void
}

export const userEventsService = service<UserEvents>('user-events')

import { service } from 'plankton'
import type { ReadonlySignal } from '@preact/signals-core'
import type { Dismissals } from '@src/lib/announcements/dismissals'

export const announcementDismissals = service<
  ReadonlySignal<Dismissals | undefined>
>('announcements.dismissals')

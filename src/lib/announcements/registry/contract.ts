import type { Announcement } from '@kittycad/lib'
import { service } from 'plankton'
import type { ReadonlySignal } from '@preact/signals-core'
import type { Dismissals } from '@src/lib/announcements/dismissals'

export const announcementDismissals = service<
  ReadonlySignal<Dismissals | undefined>
>('announcements.dismissals')

export const announcementFeed =
  service<ReadonlySignal<Announcement[] | null | undefined>>(
    'announcements.feed'
  )

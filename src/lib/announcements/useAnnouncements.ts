import { useSignals } from '@preact/signals-react/runtime'
import { announcementFeed } from '@src/lib/announcements/registry/contract'
import { useApp } from '@src/lib/boot'

export function useAnnouncements() {
  useSignals()
  const announcements = useApp().registry.optional(announcementFeed)?.value

  // The API returns active announcements newest first. Dismissal should never
  // reveal a backlog of older popups.
  const popup = announcements?.find((item) => item.tag === 'zds_popup')
  const banners = announcements?.filter(
    (item) => item.tag !== 'zds_popup' && item.tag !== 'zds_hotspot'
  )

  return {
    popup,
    banners: banners ?? [],
    loading: announcements === undefined,
    failed: announcements === null,
  }
}

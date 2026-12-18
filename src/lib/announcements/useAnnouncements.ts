import { type Announcement, meta } from '@kittycad/lib'
import { collectApiPages } from '@src/lib/apiPagination'
import { createKCClient } from '@src/lib/kcClient'
import { useEffect, useState } from 'react'

export function useAnnouncements(token?: string) {
  const [announcements, setAnnouncements] = useState<Announcement[] | null>()

  useEffect(() => {
    setAnnouncements(undefined)
    const controller = new AbortController()

    async function fetchAnnouncements() {
      try {
        const client = createKCClient(token, undefined, {
          signal: controller.signal,
        })
        const result = await collectApiPages(
          meta.get_announcements_pager({ client })
        )
        if (!controller.signal.aborted) {
          setAnnouncements(result)
        }
      } catch (e) {
        if (controller.signal.aborted) return
        setAnnouncements(null)
        console.error('Error fetching announcements:', e)
      }
    }

    void fetchAnnouncements()

    return () => {
      controller.abort()
    }
  }, [token])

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

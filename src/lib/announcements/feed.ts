import { type Announcement, meta } from '@kittycad/lib'
import { signal } from '@preact/signals-core'
import { collectApiPages } from '@src/lib/apiPagination'
import { createKCClient } from '@src/lib/kcClient'

/** Banners and the popup share one request until the last reader leaves. */
export function createAnnouncementFeed(token?: string) {
  let controller: AbortController | undefined
  const items = signal<Announcement[] | null | undefined>(undefined, {
    watched() {
      controller = new AbortController()
      void load(controller.signal)
    },
    unwatched() {
      controller?.abort()
      items.value = undefined
    },
  })

  async function load(signal: AbortSignal) {
    try {
      const client = createKCClient(token, undefined, { signal })
      const result = await collectApiPages(
        meta.get_announcements_pager({ client })
      )
      if (!signal.aborted) items.value = result
    } catch (error) {
      if (signal.aborted) return
      items.value = null
      console.error('Error fetching announcements:', error)
    }
  }

  return items
}

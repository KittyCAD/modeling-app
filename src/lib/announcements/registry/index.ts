import { computed, effect } from '@preact/signals-core'
import { factory, provide } from 'plankton'
import { personalStorage } from '@src/lib/resources/registry/personal'
import { createDismissals } from '@src/lib/announcements/dismissals'
import { createAnnouncementFeed } from '@src/lib/announcements/feed'
import { authService } from '@src/lib/auth/registry/contract'
import { observeService } from '@src/registry/inputs'
import {
  announcementDismissals,
  announcementFeed,
} from '@src/lib/announcements/registry/contract'

export default factory({
  dependencies: {
    collection: personalStorage,
    auth: observeService(authService),
  },
  create({ collection, auth }) {
    const feed = computed(() =>
      createAnnouncementFeed(auth.current.value?.token.value)
    )
    const resources = collection('announcements')
    const current = computed(() => {
      const scope = resources.value
      return scope && createDismissals(scope)
    })
    return {
      items: [
        provide(announcementDismissals, current),
        provide(
          announcementFeed,
          computed(() => feed.value.value)
        ),
      ],
      start: () => effect(() => current.value?.start()),
    }
  },
})

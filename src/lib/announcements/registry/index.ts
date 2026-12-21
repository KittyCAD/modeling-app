import { computed, effect } from '@preact/signals-core'
import { factory, provide } from 'plankton'
import { personalStorage } from '@src/lib/resources/registry/personal'
import { createDismissals } from '@src/lib/announcements/dismissals'
import { announcementDismissals } from '@src/lib/announcements/registry/contract'

export default factory({
  dependencies: { collection: personalStorage },
  create({ collection }) {
    const resources = collection('announcements')
    const current = computed(() => {
      const scope = resources.value
      return scope && createDismissals(scope)
    })
    return {
      items: [provide(announcementDismissals, current)],
      start: () => effect(() => current.value?.start()),
    }
  },
})

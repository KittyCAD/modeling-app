import { signal, computed } from '@preact/signals-core'
import type { Registry } from 'plankton'
import { workspaceTabsService } from '@src/lib/workspaces/registry/contract'

/** Global tabs retain their search across navigation. Other placements keep their own query. */
export function librarySearch(registry: Registry) {
  const localSearch = signal('')
  const search = computed(() => {
    const store = registry.required(workspaceTabsService)
    const tab = store.items.value.find(
      (item) => item.id === store.activeId.value
    )
    return tab?.scope === 'global' ? tab.query : localSearch
  })
  return {
    get query() {
      return search.value.value
    },
    setQuery: (next: string) => {
      search.peek().value = next
    },
  }
}

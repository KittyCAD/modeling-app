import { createSearch } from '@src/lib/semanticSearch/client'
import { semanticSearchService } from '@src/lib/semanticSearch/registry/contract'
import { factory, provide } from 'plankton'
export default factory({
  key: 'semanticSearch.potion',
  dependencies: {},
  create() {
    const { search, dispose } = createSearch(
      () =>
        new Worker(new URL('../worker.ts', import.meta.url), { type: 'module' })
    )
    return { items: [provide(semanticSearchService, search)], dispose }
  },
})

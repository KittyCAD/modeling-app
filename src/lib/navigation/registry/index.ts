import { createNavigationService } from '@src/lib/navigation/registry/service'
import { effect, signal, untracked } from '@preact/signals-core'
import { factory, provide } from 'plankton'
import {
  browserNavigationService,
  routerService,
  type BrowserBoundary,
} from '@src/lib/navigation/registry/contract'
import { urlPersistenceFacet } from '@src/lib/navigation/registry/persistence'
import { workspaceTabsService } from '@src/lib/workspaces/registry/contract'
import { observe, observeService } from '@src/registry/inputs'

// Check the assembled extensions before the browser mounts and on plugin changes.
const checkUrlKeys = factory({
  dependencies: { fields: observe(urlPersistenceFacet) },
  create: ({ fields }) => ({
    start: () =>
      effect(() => {
        void fields.value
      }),
  }),
})

export default [
  ...(import.meta.env.DEV ? [checkUrlKeys] : []),
  factory({
    key: 'navigation.browser',
    dependencies: { tabs: observeService(workspaceTabsService) },
    create: ({ tabs }) => {
      const service = createNavigationService()
      const mounted = signal<BrowserBoundary>()
      return {
        items: [
          provide(routerService, service),
          provide(browserNavigationService, {
            mount(boundary) {
              mounted.value = boundary
              return () => {
                if (mounted.peek() === boundary) mounted.value = undefined
              }
            },
          }),
        ],
        start: () =>
          effect(() => {
            const boundary = mounted.value
            if (boundary)
              return untracked(() =>
                boundary.start(
                  service,
                  () => tabs.current.value?.selection.value,
                  () => tabs.current.peek()?.beginVisit()
                )
              )
          }),
      }
    },
  }),
]

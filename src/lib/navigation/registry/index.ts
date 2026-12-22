import { effect, signal, untracked } from '@preact/signals-core'
import { contract, factory, provide, service } from 'plankton'
import type { createBrowserBoundary } from '@src/lib/navigation/boundary'
import { workspaceTabsService } from '@src/lib/workspaces/registry/contract'
import { routerService } from '@src/registry/contracts/router'
import { observeService } from '@src/registry/inputs'

type Boundary = ReturnType<typeof createBrowserBoundary>
export const { browserNavigationService } = contract({
  browserNavigationService: service<{
    mount: (boundary: Boundary) => () => void
  }>('navigation.browser'),
})

export default [
  factory({
    key: 'navigation.browser',
    dependencies: {
      router: observeService(routerService),
      tabs: observeService(workspaceTabsService),
    },
    create: ({ router, tabs }) => {
      const mounted = signal<Boundary>()
      return {
        items: [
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
            const service = router.current.value
            if (boundary && service)
              return untracked(() =>
                boundary.start(
                  service,
                  () => tabs.current.value?.selection.value
                )
              )
          }),
      }
    },
  }),
]

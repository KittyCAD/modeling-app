import { workspaceTabsService } from '@src/lib/workspaces/registry/contract'
import { computed } from '@preact/signals-core'
import {
  appHeaderStartItemsFacet,
  appHeaderEndItemsFacet,
  type AppHeaderItem,
} from '@src/lib/appHeader/registry/contract'
import { APP_NAME } from '@src/lib/constants'
import type { Registry } from 'plankton'

const appName: AppHeaderItem = {
  id: 'app.title',
  Component: () => (
    <span
      className="hidden self-center px-2 select-none cursor-default text-sm text-chalkboard-110 dark:text-chalkboard-20 whitespace-nowrap lg:block"
      data-testid="project-name"
    >
      {APP_NAME}
    </span>
  ),
}

export function workspaceHeaderItems(registry: Registry) {
  return {
    start: computed(() => {
      const items = registry.get(appHeaderStartItemsFacet)
      return registry.optional(workspaceTabsService)
        ? items
        : appHeaderStartItemsFacet.combine([appName, ...items])
    }),
    end: registry.observe(appHeaderEndItemsFacet),
  }
}

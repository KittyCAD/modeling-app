import { workspaceTabsService } from '@src/lib/workspaces/registry/contract'
import { useSignals } from '@preact/signals-react/runtime'
import { computed } from '@preact/signals-core'
import { AppHeader } from '@src/lib/appHeader/AppHeader'
import {
  appHeaderStartItemsFacet,
  appHeaderEndItemsFacet,
  type AppHeaderItem,
} from '@src/lib/appHeader/registry/contract'
import { APP_NAME } from '@src/lib/constants'
import type { Registry } from 'plankton'
import { useMemo } from 'react'

const homeAppName: AppHeaderItem = {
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

export function HomeAppHeader({ registry }: { registry: Registry }) {
  useSignals()
  const tabbed = !!registry.optional(workspaceTabsService)
  const items = useMemo(
    () => ({
      start: computed(() =>
        appHeaderStartItemsFacet.combine([
          ...(tabbed ? [] : [homeAppName]),
          ...registry.get(appHeaderStartItemsFacet),
        ])
      ),
      end: registry.observe(appHeaderEndItemsFacet),
    }),
    [registry, tabbed]
  )
  return (
    <AppHeader items={items} appearance={tabbed ? 'project-shell' : 'legacy'} />
  )
}

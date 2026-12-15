import { workspaceTabsService } from '@src/lib/workspaces/registry/contract'
import { AppHeader } from '@src/lib/appHeader/AppHeader'
import {
  appHeaderStartItemsFacet,
  appHeaderEndItemsFacet,
} from '@src/lib/appHeader/registry/contract'
import type { Registry } from 'plankton'

export function HomeAppHeader({ registry }: { registry: Registry }) {
  return (
    <AppHeader
      appearance={
        registry.optional(workspaceTabsService) ? 'project-shell' : 'legacy'
      }
      items={{
        start: registry.observe(appHeaderStartItemsFacet),
        end: registry.observe(appHeaderEndItemsFacet),
      }}
    />
  )
}

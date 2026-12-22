import { companionsFacet } from '@src/lib/workspaces/registry/companions'
import { homeInvitation } from '@src/lib/home/registry/contract'
import { startsInHome } from '@src/lib/home/startup'
import { computed } from '@preact/signals-core'
import type { Registry } from 'plankton'
import { createHomeWorkspace } from '@src/lib/home/workspace'
import {
  workspaceAreasFacet,
  workspaceDefinitionsFacet,
  workspaceTabsService,
} from '@src/lib/workspaces/registry/contract'
import { routerService } from '@src/registry/contracts/router'
import { userFeaturesService } from '@src/registry/contracts/userFeatures'

export function homeWorkspaceFor(registry: Registry) {
  const controller = createHomeWorkspace({
    tabs: computed(() => registry.required(workspaceTabsService)),
    router: computed(() => registry.required(routerService)),
    definitions: registry.observe(workspaceDefinitionsFacet),
    areas: registry.observe(workspaceAreasFacet),
    companions: registry.observe(companionsFacet),
    homebase: computed(() =>
      startsInHome(
        registry.required(workspaceTabsService).startupWorkspace?.value,
        registry.optional(userFeaturesService)
      )
    ),
  })
  return {
    ...controller,
    startupPrompt: computed(
      () => registry.optional(homeInvitation)?.prompt.value
    ),
  }
}

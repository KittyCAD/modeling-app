import { companionsFacet } from '@src/lib/workspaces/registry/companions'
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
  return createHomeWorkspace({
    tabs: computed(() => registry.required(workspaceTabsService)),
    router: computed(() => registry.required(routerService)),
    definitions: registry.observe(workspaceDefinitionsFacet),
    areas: registry.observe(workspaceAreasFacet),
    companions: registry.observe(companionsFacet),
    homebase: computed(() => {
      const startup =
        registry.required(workspaceTabsService).startupWorkspace?.value
      if (startup === 'home') return true
      if (startup === 'libraries') return false
      const features = registry.optional(userFeaturesService)
      return features ? features.has('zds_homebase', false) : true
    }),
  })
}

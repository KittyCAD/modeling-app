import { companionsFacet } from '@src/lib/workspaces/registry/companions'
import { computed } from '@preact/signals-core'
import type { Registry } from 'plankton'
import { createGlobalWorkspace } from '@src/lib/workspaces/globalWorkspace'
import {
  navigationFacet,
  workspaceAreasFacet,
  workspaceDefinitionsFacet,
  workspaceTabsService,
} from '@src/lib/workspaces/registry/contract'
import { routerService } from '@src/lib/navigation/registry/contract'
import { userFeaturesService } from '@src/registry/contracts/userFeatures'

export function globalWorkspaceFor(registry: Registry) {
  return createGlobalWorkspace({
    tabs: computed(() => registry.required(workspaceTabsService)),
    router: computed(() => registry.required(routerService)),
    definitions: registry.observe(workspaceDefinitionsFacet),
    navigation: registry.observe(navigationFacet),
    areas: registry.observe(workspaceAreasFacet),
    companions: registry.observe(companionsFacet),
    homebase: computed(() => {
      const features = registry.optional(userFeaturesService)
      return features ? features.has('zds_homebase', false) : true
    }),
  })
}

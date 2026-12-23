import { launchFacet } from '@src/lib/navigation/registry/launch'
import { urlPersistenceFacet } from '@src/lib/navigation/registry/persistence'
import { persistentQuery } from '@src/lib/navigation/launch'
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
  const launches = registry.observe(launchFacet)
  const fields = registry.observe(urlPersistenceFacet)
  return createGlobalWorkspace({
    retainedQuery: (search) =>
      persistentQuery(search, launches.peek(), fields.peek()),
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

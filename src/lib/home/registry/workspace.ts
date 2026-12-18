import { areaKeysService } from '@src/lib/workspaces/registry/areaShortcuts'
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

export function homeWorkspaceFor(registry: Registry) {
  return createHomeWorkspace({
    areaKeys: computed(() => registry.optional(areaKeysService)),
    tabs: computed(() => registry.required(workspaceTabsService)),
    router: computed(() => registry.required(routerService)),
    definitions: registry.observe(workspaceDefinitionsFacet),
    areas: registry.observe(workspaceAreasFacet),
    companions: registry.observe(companionsFacet),
  })
}

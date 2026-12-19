import { isManufactureProject } from '@src/lib/manufacturing/registry/contract'
import { lazy } from 'react'
import { contribute, factory } from 'plankton'
import {
  commandsFacet,
  GLOBAL_COMMAND_SCOPES,
} from '@src/registry/contracts/commands'
import { routerService } from '@src/registry/contracts/router'
import { observe, observeService } from '@src/registry/inputs'
import {
  destinationFor,
  interfaceShortcuts,
  shortcutSection,
} from '@src/lib/home/destinations'
import { openHomeTab } from '@src/lib/workspaces/tabTransition'
import { showsWorkspaceTabs } from '@src/lib/workspaces/tabActions'
import {
  type AreaContribution,
  workspaceAreasFacet,
  workspaceDefinitionsFacet,
  workspaceTabsService,
} from '@src/lib/workspaces/registry/contract'

const Design = lazy(() => import('@src/lib/designAreas/Design'))

const areas: AreaContribution[] = [
  {
    id: 'cad',
    availableIn: (workspace) =>
      workspace !== 'manufacture' && !isManufactureProject(workspace),
    scope: 'global',
    label: 'Projects',
    icon: 'model',
    Component: Design,
  },
  {
    id: 'manufacturing',
    availableIn: (workspace) =>
      workspace !== 'manufacture' && !isManufactureProject(workspace),
    scope: 'global',
    label: 'Manufacturing',
    icon: 'factory',
    Component: lazy(async () => ({
      default: (await import('@src/lib/designAreas/DesignAreas')).Manufacturing,
    })),
  },
  {
    id: 'interface',
    scope: 'global',
    label: 'Interface',
    icon: 'layout',
    Component: lazy(async () => ({
      default: (await import('@src/lib/designAreas/DesignAreas')).Interface,
    })),
  },
]

// Composer and the command palette both read this facet.
const shortcutCommands = factory({
  dependencies: {
    tabs: observeService(workspaceTabsService),
    router: observeService(routerService),
    definitions: observe(workspaceDefinitionsFacet),
    types: observe(workspaceAreasFacet),
  },
  create: ({ tabs, router, definitions, types }) => ({
    items: interfaceShortcuts.map(({ label, command, icon, target }) =>
      contribute(commandsFacet, () => {
        const store = tabs.current.value
        const navigation = router.current.value
        const workspace = destinationFor(
          shortcutSection(target),
          definitions.value
        )
        const { area, ...params } = target
        if (
          !store ||
          !navigation ||
          !workspace ||
          !showsWorkspaceTabs(navigation.location.value.pathname) ||
          !types.value.some(
            (type) => type.id === area && type.scope === 'global'
          )
        )
          return
        return {
          name: target.guide ?? label,
          displayName: command,
          groupId: 'interface',
          description: command,
          icon,
          scopes: GLOBAL_COMMAND_SCOPES,
          needsReview: false,
          onSubmit: () =>
            openHomeTab(store, navigation.navigate, workspace, area, params),
        }
      })
    ),
  }),
})

export default [
  areas.map((area) => contribute(workspaceAreasFacet, () => area)),
  shortcutCommands,
]

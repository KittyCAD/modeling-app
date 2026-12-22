import { deferOperation } from '@src/lib/commands/operation'
import { computed } from '@preact/signals-core'
import { contribute, factory } from 'plankton'
import { createElement, lazy } from 'react'
import {
  destinationFor,
  interfaceShortcuts,
  type InterfaceTool,
} from '@src/lib/apiAccount/shortcuts'
import {
  workspaceAreasFacet,
  workspaceDefinitionsFacet,
  workspaceTabsService,
  type AreaContribution,
} from '@src/lib/workspaces/registry/contract'
import { showsWorkspaceTabs } from '@src/lib/workspaces/tabActions'
import { openHomeTab } from '@src/lib/workspaces/tabTransition'
import {
  commandsFacet,
  GLOBAL_COMMAND_SCOPES,
} from '@src/registry/contracts/commands'
import { routerService } from '@src/registry/contracts/router'
import { observe, observeService } from '@src/registry/inputs'

const Interface = lazy(async () => ({
  default: (await import('@src/lib/apiAccount/Interface')).Interface,
}))

/** The Area stays mounted as destinations come and go. Its buttons and
 * the command palette share the same live navigation targets. */
export const interfaceArea = factory({
  dependencies: {
    tabs: observeService(workspaceTabsService),
    router: observeService(routerService),
    definitions: observe(workspaceDefinitionsFacet),
    types: observe(workspaceAreasFacet),
  },
  create({ tabs, router, definitions, types }) {
    const shortcuts = interfaceShortcuts.map(
      ({ label, command, icon, target }) => {
        const destination = computed(() => {
          const store = tabs.current.value
          const navigation = router.current.value
          const workspace = destinationFor(
            target,
            definitions.value,
            types.value
          )
          if (store && navigation && workspace)
            return { store, navigation, workspace }
        })
        const tool: InterfaceTool = {
          label,
          icon,
          async open() {
            const current = destination.peek()
            if (!current) return
            const { area, ...params } = target
            await openHomeTab(
              current.store,
              current.navigation.navigate,
              current.workspace,
              area,
              params
            )
          },
        }
        const binding = contribute(commandsFacet, () => {
          const current = destination.value
          if (
            !current ||
            !showsWorkspaceTabs(current.navigation.location.value.pathname)
          )
            return
          return {
            name: 'guide' in target ? target.guide : label,
            displayName: command,
            groupId: 'interface',
            description: command,
            icon,
            scopes: GLOBAL_COMMAND_SCOPES,
            needsReview: false,
            operation: deferOperation(() => tool.open()),
          }
        })
        return { target, tool, destination, binding }
      }
    )
    const tools = computed(() =>
      shortcuts.flatMap(({ tool, destination }) =>
        destination.value ? [tool] : []
      )
    )
    // Both introduction actions follow the token destination. Re-read it
    // at invocation so an old button cannot navigate through a stale router.
    const token = shortcuts.find(
      ({ target }) =>
        target.area === 'api.tokens' && target.action === 'new-token'
    )
    const introduction = computed(() => {
      if (!token?.destination.value) return
      return {
        create: token.tool,
        async openWorkspace() {
          const current = token.destination.peek()
          if (current)
            await openHomeTab(
              current.store,
              current.navigation.navigate,
              current.workspace
            )
        },
      }
    })
    const area: AreaContribution = {
      id: 'interface',
      scope: 'global',
      label: 'Interface',
      icon: 'layout',
      Component: ({ config }) =>
        createElement(Interface, {
          tools,
          introduction: config?.intro === true ? introduction : undefined,
        }),
    }
    return {
      items: [
        contribute(workspaceAreasFacet, () => area),
        ...shortcuts.map(({ binding }) => binding),
      ],
    }
  },
})

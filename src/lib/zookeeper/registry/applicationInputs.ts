import { inlineComposerService } from '@src/lib/composer/registry/contract'
import { paletteCommands } from '@src/lib/commands/paletteCommands'
import { areaLookupsFacet } from '@src/lib/zookeeper/registry/contract'
import type { Registry } from 'plankton'
import {
  editorsService,
  type EditorAreaGroup,
} from '@src/lib/editors/registry/contract'
import { modelingViewContextsService } from '@src/lib/kcl/registry/contract'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import { workspaceCommandAreas } from '@src/lib/workspaces/automation'
import {
  workspaceAreasFacet,
  workspaceTabsService,
} from '@src/lib/workspaces/registry/contract'
import {
  commandScopeService,
  commandSystemService,
  type CommandSystemService,
} from '@src/registry/contracts/commands'
import { routerService } from '@src/lib/navigation/registry/contract'
import { settingsService } from '@src/registry/contracts/settings'

/** A connection can outlive the view, its Tab and the service providers. */
export function applicationInputs(registry: Registry) {
  const tabs = () => registry.optional(workspaceTabsService)
  return {
    lookups: registry.observe(areaLookupsFacet),
    composerFormOpen: () =>
      registry.optional(inlineComposerService)?.hasOpenForm(),
    commandSystem: () => registry.optional(commandSystemService),
    scopes: () =>
      registry.optional(commandScopeService)?.getCurrentScopes() ?? [],
    palette: (system: CommandSystemService) =>
      paletteCommands(registry, system.actor.getSnapshot().context.commands),
    settings: () => registry.optional(settingsService),
    router: () => registry.optional(routerService),
    modelingView: (group: EditorAreaGroup) =>
      registry.optional(modelingViewContextsService)?.peek().get(group),
    tabId: () => tabs()?.activeId.value,
    arrangement: () => tabs()?.selection.value?.arrangement,
    areas(opening: OpenProjectSession, group?: EditorAreaGroup) {
      const store = tabs()
      const selection = store?.selection.peek()
      if (!store || !selection) return []
      return (
        workspaceCommandAreas({
          tabs: store,
          selection,
          opening,
          group,
          editors: registry.optional(editorsService),
          areas: registry.get(workspaceAreasFacet),
        })?.choices ?? []
      )
    },
  }
}

export type ApplicationInputs = ReturnType<typeof applicationInputs>

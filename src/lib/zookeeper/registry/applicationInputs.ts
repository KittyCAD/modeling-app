import { areaLookupsFacet } from '@src/lib/zookeeper/registry/contract'
import type { Registry } from 'plankton'
import { isCommandVisibleInSearch } from '@src/components/CommandBar/commandSearchVisibility'
import type { Command } from '@src/lib/commandTypes'
import type { ContextualCommandSource } from '@src/lib/commands/contextual'
import {
  editorsService,
  type EditorAreaGroup,
} from '@src/lib/editors/registry/contract'
import { modelingViewContextsService } from '@src/lib/kcl/registry/contract'
import type { OpenProjectSession } from '@src/lib/projectSession/next/contract'
import { personalPluginsService } from '@src/lib/personalPlugins/registry/contract'
import { selectedTab } from '@src/lib/workspaces/tabs'
import { workspaceCommandAreas } from '@src/lib/workspaces/automation'
import {
  workspaceAreasFacet,
  workspaceTabsService,
} from '@src/lib/workspaces/registry/contract'
import {
  commandKey,
  commandScopesFacet,
  commandScopeService,
  commandSystemService,
  contextualCommandsService,
  getCommandPaletteScopes,
  getEffectiveCommandScopeSet,
  isCommandSearchable,
  type CommandSystemService,
} from '@src/registry/contracts/commands'
import { routerService } from '@src/lib/navigation/registry/contract'
import { settingsService } from '@src/registry/contracts/settings'

export function canRunCommand(command: Command) {
  return (
    !command.disabled &&
    (command.machineActor?.getSnapshot().can({ type: command.name }) ?? true)
  )
}

export function paletteContext(registry: Registry) {
  return {
    ids: registry.optional(commandScopeService)?.getCurrentScopes() ?? [],
    source: registry.optional(contextualCommandsService)?.active.peek(),
  }
}

/** A focused composer keeps its original view. An unfocused scene may still offer commands. */
export function paletteCommands(
  registry: Registry,
  registered: readonly Command[],
  context: {
    ids: readonly string[]
    source?: ContextualCommandSource
  } = paletteContext(registry)
) {
  const source =
    context.source ??
    registry.optional(contextualCommandsService)?.paletteFallback.value
  const scopes = getEffectiveCommandScopeSet(
    getCommandPaletteScopes([...context.ids, ...(source?.scopes.value ?? [])]),
    registry.observe(commandScopesFacet).value
  )
  const all = [...registered, ...(source?.commands.value ?? [])]
  return [
    ...new Map(all.map((command) => [commandKey(command), command])).values(),
  ].filter(
    (command) =>
      isCommandVisibleInSearch(command) &&
      isCommandSearchable(command, scopes) &&
      canRunCommand(command)
  )
}

/** A connection can outlive the view, its Tab and the service providers. */
export function applicationInputs(registry: Registry) {
  const tabs = () => registry.optional(workspaceTabsService)
  return {
    lookups: registry.observe(areaLookupsFacet),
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
    pluginReview(opening: OpenProjectSession) {
      const store = tabs()
      if (!store || !registry.optional(personalPluginsService)) return
      const tab = selectedTab(store)
      const selection = store.selection.value
      if (
        !tab ||
        tab.scope === 'global' ||
        tab.opening !== opening ||
        selection?.tabId !== tab.id ||
        !selection.openFile
      )
        return
      return {
        openFile: selection.openFile,
        file: tab.file,
        workspace: selection.workspace.id,
      }
    },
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

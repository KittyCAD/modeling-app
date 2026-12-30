import { diagnosticSources } from '@src/lib/editorProblems/registry/contract'
import { tabScopeFacet } from '@src/lib/workspaces/registry/tabScopes'
import { projectMenuItemsFacet } from '@src/lib/projectSession/next/projectMenu'
import { projectStorageProvidersFacet } from '@src/lib/projectSession/storage'
import { companionsFacet } from '@src/lib/workspaces/registry/companions'
import { routerService } from '@src/lib/navigation/registry/contract'
import {
  workspaceAreasFacet,
  workspaceDefinitionsFacet,
  workspaceTabsService,
  navigationFacet,
} from '@src/lib/workspaces/registry/contract'
import { authService } from '@src/lib/auth/registry/contract'
import { homeProjectEntriesFacet } from '@src/registry/contracts/homeProjects'
import {
  statusBarGlobalItemsFacet,
  statusBarLocalItemsFacet,
} from '@src/lib/statusBar/registry/contract'
import { workspaceVisibilityService } from '@src/lib/workspaces/registry/visibility'
import { projectConversationInputs } from '@src/lib/zookeeper/registry/projectConversationInputs'
import { modelingViewContextsService } from '@src/lib/kcl/registry/contract'
import { editorSaveService } from '@src/lib/save/registry/contract'
import { settingsService } from '@src/registry/contracts/settings'
import { commandSystemService } from '@src/registry/contracts/commands'
import { computed } from '@preact/signals-core'
import type { Registry } from 'plankton'
import { workspaceHeaderItems } from '@src/lib/appHeader/registry/workspaceHeaderItems'
import {
  editorsService,
  editorNamingService,
  editorTabIndicatorsFacet,
} from '@src/lib/editors/registry/contract'
import { projectSessionService } from '@src/lib/projectSession/next/contract'
import { selectedTab } from '@src/lib/workspaces/tabs'

/** Read current providers and contributions for the lifetime of the shared shell. */
export function workspaceShellInputs(registry: Registry) {
  return {
    router: computed(() => registry.required(routerService)),
    scopes: registry.observe(tabScopeFacet),
    tabs: computed(() => registry.optional(workspaceTabsService)),
    storage: registry.observe(projectStorageProvidersFacet),
    navigation: registry.observe(navigationFacet),
    areas: registry.observe(workspaceAreasFacet),
    companions: registry.observe(companionsFacet),
    definitions: registry.observe(workspaceDefinitionsFacet),
    visibility: computed(() => registry.optional(workspaceVisibilityService)),
    auth: computed(() => registry.optional(authService)),
    homeProjects: registry.observe(homeProjectEntriesFacet),
    projectMenu: registry.observe(projectMenuItemsFacet),
    session: computed(() => {
      const projects = registry.optional(projectSessionService)
      const current = projects?.currentSession.value
      const tabs = registry.optional(workspaceTabsService)
      if (!current || !tabs) return current
      const active = selectedTab(tabs)
      if (!active || active.scope === 'global' || active.opening === current)
        return current
      // The loader selects the next session before the router commits its entry.
      // Keep the displayed project and its file together until then.
      const entry = registry.required(routerService).selection.value
      return !active.opening.signal.aborted &&
        tabs.selection.value?.entryKey === entry.key
        ? active.opening
        : current
    }),
    conversation: projectConversationInputs(registry),
    commands: computed(() => registry.required(commandSystemService)),
    modelingContexts: computed(() =>
      registry.optional(modelingViewContextsService)
    ),
    save: computed(() => registry.optional(editorSaveService)),
    projects: computed(() => registry.required(projectSessionService)),
    settings: computed(() => registry.required(settingsService)),
    header: workspaceHeaderItems(registry),
    editors: computed(() => registry.required(editorsService)),
    naming: computed(() => registry.optional(editorNamingService)),
    localStatusItems: registry.observe(statusBarLocalItemsFacet),
    globalStatusItems: registry.observe(statusBarGlobalItemsFacet),
    reports: registry.observe(diagnosticSources),
    indicators: registry.observe(editorTabIndicatorsFacet),
  }
}
export type WorkspaceShellInputs = ReturnType<typeof workspaceShellInputs>

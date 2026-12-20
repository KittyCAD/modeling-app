import { areaKeysService } from '@src/lib/workspaces/registry/areaShortcuts'
import { projectMenuItemsFacet } from '@src/lib/projectSession/next/projectMenu'
import { projectStorageProvidersFacet } from '@src/lib/projectSession/storage'
import { companionsFacet } from '@src/lib/workspaces/registry/companions'
import { routerService } from '@src/registry/contracts/router'
import {
  workspaceTabsService,
  navigationFacet,
} from '@src/lib/workspaces/registry/contract'
import { authService } from '@src/lib/auth/registry/contract'
import { homeProjectEntriesFacet } from '@src/registry/contracts/homeProjects'
import { statusBarGlobalItemsFacet } from '@src/lib/statusBar/registry/contract'
import { workspaceVisibilityService } from '@src/lib/workspaces/registry/visibility'
import { projectConversationInputs } from '@src/lib/zookeeper/registry/projectConversationInputs'
import { modelingViewContextsService } from '@src/lib/kcl/registry/contract'
import { editorSaveService } from '@src/lib/save/registry/contract'
import { settingsService } from '@src/registry/contracts/settings'
import { commandSystemService } from '@src/registry/contracts/commands'
import { computed } from '@preact/signals-core'
import type { Registry } from 'plankton'
import {
  appHeaderStartItemsFacet,
  appHeaderEndItemsFacet,
} from '@src/lib/appHeader/registry/contract'
import {
  editorsService,
  editorNamingService,
  editorTabIndicatorsFacet,
} from '@src/lib/editors/registry/contract'
import { projectSessionService } from '@src/lib/projectSession/next/contract'

import {
  workspaceAreasFacet,
  workspaceDefinitionsFacet,
} from '@src/lib/workspaces/registry/contract'
export function projectShellInputs(registry: Registry) {
  return {
    router: computed(() => registry.required(routerService)),
    tabs: computed(() => registry.optional(workspaceTabsService)),
    storage: registry.observe(projectStorageProvidersFacet),
    navigation: registry.observe(navigationFacet),
    areas: registry.observe(workspaceAreasFacet),
    companions: registry.observe(companionsFacet),
    definitions: registry.observe(workspaceDefinitionsFacet),
    areaKeys: computed(() => registry.optional(areaKeysService)),
    visibility: computed(() => registry.optional(workspaceVisibilityService)),
    auth: computed(() => registry.optional(authService)),
    homeProjects: registry.observe(homeProjectEntriesFacet),
    projectMenu: registry.observe(projectMenuItemsFacet),
    session: computed(
      () => registry.optional(projectSessionService)?.currentSession.value
    ),
    conversation: projectConversationInputs(registry),
    commands: computed(() => registry.required(commandSystemService)),
    modelingContexts: computed(() =>
      registry.optional(modelingViewContextsService)
    ),
    save: computed(() => registry.optional(editorSaveService)),
    projects: computed(() => registry.required(projectSessionService)),
    settings: computed(() => registry.required(settingsService)),
    header: {
      start: registry.observe(appHeaderStartItemsFacet),
      end: registry.observe(appHeaderEndItemsFacet),
    },
    editors: computed(() => registry.required(editorsService)),
    naming: computed(() => registry.optional(editorNamingService)),
    globalStatusItems: registry.observe(statusBarGlobalItemsFacet),
    indicators: registry.observe(editorTabIndicatorsFacet),
  }
}
export type ProjectShellInputs = ReturnType<typeof projectShellInputs>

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
import { wasmPromiseFacet } from '@src/registry/contracts/wasm'
import { editorSaveService } from '@src/lib/save/registry/contract'
import { settingsService } from '@src/registry/contracts/settings'
import { fileOperationsService } from '@src/registry/contracts/fileOperations'
import { keymapService } from '@src/registry/contracts/keymap'
import { projectHistoryService } from '@src/lib/projectSession/next/history'
import { projectStorageProvidersFacet } from '@src/lib/projectSession/storage'
import { projectExplorerRowContextMenuItemsFacet } from '@src/registry/contracts/projectExplorer'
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
    navigation: registry.observe(navigationFacet),
    areas: registry.observe(workspaceAreasFacet),
    definitions: registry.observe(workspaceDefinitionsFacet),
    visibility: computed(() => registry.optional(workspaceVisibilityService)),
    auth: computed(() => registry.optional(authService)),
    homeProjects: registry.observe(homeProjectEntriesFacet),
    session: computed(
      () => registry.optional(projectSessionService)?.currentSession.value
    ),
    conversation: projectConversationInputs(registry),
    commands: computed(() => registry.required(commandSystemService)),
    modelingContexts: computed(() =>
      registry.optional(modelingViewContextsService)
    ),
    wasm: registry.observe(wasmPromiseFacet),
    save: computed(() => registry.optional(editorSaveService)),
    projects: computed(() => registry.required(projectSessionService)),
    settings: computed(() => registry.required(settingsService)),
    files: computed(() => registry.required(fileOperationsService)),
    keymap: computed(() => registry.optional(keymapService)),
    history: computed(() => registry.optional(projectHistoryService)),
    storage: registry.observe(projectStorageProvidersFacet),
    rowItems: registry.observe(projectExplorerRowContextMenuItemsFacet),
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

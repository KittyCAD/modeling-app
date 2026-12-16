import { projectClientCommandsService } from '@src/lib/zookeeper/registry/contract'
import { routerService } from '@src/registry/contracts/router'
import {
  workspaceTabsService,
  workspaceDefinitionsFacet,
  workspaceAreasFacet,
  navigationFacet,
} from '@src/lib/workspaces/registry/contract'
import { statusBarGlobalItemsFacet } from '@src/registry/contracts/statusBar'
import { authService } from '@src/lib/auth/registry/contract'
import { billingService } from '@src/lib/billing/registry/contract'
import { projectOperationsService } from '@src/registry/contracts/fileOperations'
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

import { getEditableCopyAction } from '@src/lib/cloudProjects/EditableCopyButton'
import { findHomeProjectByPath } from '@src/lib/homeProjects'
import {
  homeProjectActionsService,
  homeProjectEntriesFacet,
} from '@src/registry/contracts/homeProjects'

export function projectShellInputs(registry: Registry) {
  return {
    router: computed(() => registry.required(routerService)),
    projectClientCommands: computed(() =>
      registry.optional(projectClientCommandsService)
    ),
    tabs: computed(() => registry.optional(workspaceTabsService)),
    workspaces: registry.observe(workspaceDefinitionsFacet),
    areas: registry.observe(workspaceAreasFacet),
    navigation: registry.observe(navigationFacet),
    session: computed(
      () => registry.optional(projectSessionService)?.currentSession.value
    ),
    auth: computed(() => registry.optional(authService)),
    editableCopy: (path: string) =>
      getEditableCopyAction(
        findHomeProjectByPath(
          registry.observe(homeProjectEntriesFacet).value,
          path
        ),
        registry.optional(commandSystemService),
        registry.optional(homeProjectActionsService)
      ),
    billing: computed(() => registry.optional(billingService)),
    projectOperations: computed(() =>
      registry.optional(projectOperationsService)
    ),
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

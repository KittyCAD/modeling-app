import {
  projectClientCommandsService,
  zookeeperQuickPromptService,
  projectConnectionsService,
} from '@src/lib/zookeeper/registry/contract'
import { authService } from '@src/lib/auth/registry/contract'
import { billingService } from '@src/lib/billing/registry/contract'
import { modelingViewContextsService } from '@src/lib/kcl/registry/contract'
import { getEditableCopyAction } from '@src/lib/cloudProjects/EditableCopyButton'
import { findCatalogProjectByPath } from '@src/lib/projectLibraries/catalog'
import { projectLibrariesService } from '@src/lib/projectLibraries/registry/contract'
import { projectCatalogEntriesFacet } from '@src/lib/projectLibraries/registry/catalog'
import type { Registry } from 'plankton'
import { computed } from '@preact/signals-core'
import { editorSaveService } from '@src/lib/save/registry/contract'
import {
  editorsService,
  type EditorAreaGroup,
} from '@src/lib/editors/registry/contract'
import { commandSystemService } from '@src/registry/contracts/commands'
import { settingsService } from '@src/registry/contracts/settings'
import {
  fileOperationsService,
  projectOperationsService,
} from '@src/registry/contracts/fileOperations'
import { projectSessionService } from '@src/lib/projectSession/next/contract'
import { projectStorageProvidersFacet } from '@src/lib/projectSession/storage'

/** The conversation follows the selected view without retaining its machine or scene. */
export function projectConversationInputs(registry: Registry) {
  return {
    connections: computed(() => registry.optional(projectConnectionsService)),
    projectClientCommands: computed(() =>
      registry.optional(projectClientCommandsService)
    ),
    prompts: computed(() => registry.optional(zookeeperQuickPromptService)),
    auth: computed(() => registry.optional(authService)),
    editableCopy: (path: string) =>
      getEditableCopyAction(
        findCatalogProjectByPath(
          registry.observe(projectCatalogEntriesFacet).value,
          path
        ),
        registry.optional(commandSystemService),
        registry.optional(projectLibrariesService)
      ),
    billing: computed(() => registry.optional(billingService)),
    projectOperations: computed(() =>
      registry.optional(projectOperationsService)
    ),
    editors: computed(() => registry.required(editorsService)),
    saving: computed(() => registry.optional(editorSaveService)),
    projects: computed(() => registry.required(projectSessionService)),
    settings: computed(() => registry.required(settingsService)),
    files: computed(() => registry.required(fileOperationsService)),
    storage: registry.observe(projectStorageProvidersFacet),
    documentFor(view: EditorAreaGroup) {
      return registry.optional(modelingViewContextsService)?.value.get(view)
        ?.document?.value
    },
  }
}

export type ProjectConversationInputs = ReturnType<
  typeof projectConversationInputs
>

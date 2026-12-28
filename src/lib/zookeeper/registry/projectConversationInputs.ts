import {
  projectClientCommandsService,
  zookeeperQuickPromptService,
  projectConnectionsService,
} from '@src/lib/zookeeper/registry/contract'
import { homeComposerPrompts } from '@src/lib/zookeeper/registry/composer'
import { authService } from '@src/lib/auth/registry/contract'
import { billingService } from '@src/lib/billing/registry/contract'
import { modelingViewContextsService } from '@src/lib/kcl/registry/contract'
import { getEditableCopyAction } from '@src/lib/cloudProjects/EditableCopyButton'
import { findHomeProjectByPath } from '@src/lib/homeProjects'
import {
  homeProjectActionsService,
  homeProjectEntriesFacet,
} from '@src/registry/contracts/homeProjects'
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
    homeReasoning: computed(
      () => registry.optional(homeComposerPrompts)?.reasoning.value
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

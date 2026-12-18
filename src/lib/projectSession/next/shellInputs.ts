import { workspaceAreasFacet } from '@src/lib/workspaces/registry/contract'
import { authService } from '@src/lib/auth/registry/contract'
import { routerService } from '@src/registry/contracts/router'
import { homeProjectEntriesFacet } from '@src/registry/contracts/homeProjects'
import { layoutPaneToolbarsFacet } from '@src/lib/layout/registry/contract'
import { projectPaneService } from '@src/lib/projectSession/registry/paneCommands'
import { statusBarGlobalItemsFacet } from '@src/lib/statusBar/registry/contract'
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

export function projectShellInputs(registry: Registry) {
  return {
    auth: computed(() => registry.optional(authService)),
    homeProjects: registry.observe(homeProjectEntriesFacet),
    router: computed(() => registry.optional(routerService)),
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
    paneToolbars: registry.observe(layoutPaneToolbarsFacet),
    areas: registry.observe(workspaceAreasFacet),
    panes: computed(() => registry.optional(projectPaneService)),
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

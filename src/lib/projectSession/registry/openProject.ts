import type { App } from '@src/lib/app'
import { cloudStorageService } from '@src/lib/cloudProjects/registry/contract'
import type {
  CloudProjectAddress,
  LocalProjectAddress,
} from '@src/lib/projectSession/address'
import { projectSessionService } from '@src/lib/projectSession/next/contract'
import { openProjectSession } from '@src/lib/projectSession/next/openProjectSession'
import { openProjectRouteEditor } from '@src/lib/projectSession/next/routeEditor'
import { projectSettingsService } from '@src/lib/settings/registry/contract'
import {
  type ProjectDestination,
  workspaceTabsService,
} from '@src/lib/workspaces/registry/contract'
import { fileOperationsService } from '@src/registry/contracts/fileOperations'

export type ProjectSource =
  | LocalProjectAddress
  | (CloudProjectAddress & { versionId?: string })

/** Capture the providers for this attempt. A replacement must not inherit pending work. */
export function openProject(
  app: App,
  {
    source,
    target,
    signal,
  }: {
    source: ProjectSource
    target: ProjectDestination
    signal: AbortSignal
  }
) {
  const origin =
    source.type === 'cloud'
      ? { ...source, cloud: app.registry.required(cloudStorageService) }
      : source
  const files = app.registry.required(fileOperationsService)
  const projects = app.registry.required(projectSessionService)
  return openProjectSession(origin, target, signal, {
    projects,
    files,
    ownsServices: () =>
      app.registry.optional(projectSessionService) === projects &&
      (origin.type === 'local' ||
        app.registry.optional(cloudStorageService) === origin.cloud),
    retained:
      app.registry
        .optional(workspaceTabsService)
        ?.items.peek()
        .flatMap((tab) => (tab.scope === 'global' ? [] : [tab.opening])) ?? [],
    libraries: () => app.settings.get().app.libraries.current,
    prepare: (settings, lifetime) =>
      app.registry.required(projectSettingsService).prepare(settings, lifetime),
    closeLegacyProject: () => app.closeLegacyProject?.(),
    openEditor: (session, file) =>
      openProjectRouteEditor(app, session, file, signal, files),
  })
}

import type { App } from '@src/lib/app'
import type { LoadInput } from '@src/lib/navigation/navigation'
import { cloudStorageService } from '@src/lib/cloudProjects/registry/contract'
import type {
  ProjectSource,
  ProjectTarget,
} from '@src/lib/projectSession/address'
import { projectSessionService } from '@src/lib/projectSession/next/contract'
import { openProjectSession } from '@src/lib/projectSession/next/openProjectSession'
import { openProjectRouteEditor } from '@src/lib/projectSession/next/routeEditor'
import { projectSettingsService } from '@src/lib/settings/registry/contract'
import { fileOperationsService } from '@src/registry/contracts/fileOperations'

/** Capture the providers for this attempt. A replacement must not inherit pending work. */
export function openProject(
  app: App,
  {
    source,
    target,
    signal,
    stageSelection,
  }: {
    source: ProjectSource
    target: ProjectTarget
    signal: AbortSignal
    stageSelection?: LoadInput['stageSelection']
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
    stageSelection,
    ownsServices: () =>
      app.registry.optional(projectSessionService) === projects &&
      (origin.type === 'local' ||
        app.registry.optional(cloudStorageService) === origin.cloud),
    libraries: () => app.settings.get().app.libraries.current,
    prepare: (settings, lifetime) =>
      app.registry.required(projectSettingsService).prepare(settings, lifetime),
    closeLegacyProject: () => app.closeLegacyProject?.(),
    openEditor: (session, file) =>
      openProjectRouteEditor(app, session, file, signal, files),
  })
}

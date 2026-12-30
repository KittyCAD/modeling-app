import type { App } from '@src/lib/app'
import type { LoadInput } from '@src/lib/navigation/navigation'
import { cloudStorageService } from '@src/lib/cloudProjects/registry/contract'
import { editorsService } from '@src/lib/editors/registry/contract'
import type {
  ProjectSource,
  ProjectTarget,
} from '@src/lib/projectSession/address'
import { projectSessionService } from '@src/lib/projectSession/next/contract'
import { openProjectSession } from '@src/lib/projectSession/next/openProjectSession'
import { openProjectRouteEditor } from '@src/lib/projectSession/next/routeEditor'
import { editorSaveService } from '@src/lib/save/registry/contract'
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
    openEditor: (session, file) => {
      const open = () =>
        openProjectRouteEditor(app, session, file, signal, files)
      const saving =
        origin.type === 'local' && app.registry.optional(editorSaveService)
      if (!saving) return open()
      // Returning to a buffer during its own save reuses the live document.
      // It doesn't read the file and must not wait for that write to finish.
      const editors = app.registry.required(editorsService)
      const existing = editors.editors
        .peek()
        .find(
          (editor) =>
            editors.openingFor(editor) === session &&
            editor.src.peek() === file.path
        )
      if (existing && saving.state(existing).peek().saving) {
        return open()
      }
      // Register the buffer before a background writer can finish and
      // publish its changes, or read the result of an earlier write.
      return saving.withSourceLock([file.path], async () => {
        // A canceled read cannot register an editor. Stop holding up the
        // next visit while the filesystem finishes that read.
        const lifetime = AbortSignal.any([signal, session.signal])
        if (lifetime.aborted) return
        const canceled = Promise.withResolvers<undefined>()
        const cancel = () => canceled.resolve(undefined)
        lifetime.addEventListener('abort', cancel, { once: true })
        try {
          return await Promise.race([open(), canceled.promise])
        } finally {
          lifetime.removeEventListener('abort', cancel)
        }
      })
    },
  })
}

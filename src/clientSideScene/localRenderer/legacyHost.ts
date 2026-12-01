import type { KclManager } from '@src/lang/KclManager'
import { resultRuns } from '@src/lib/test062Trace'
import { jsAppSettings } from '@src/lib/settings/settingsUtils'
import type { LocalRendererHost } from '@src/clientSideScene/localRenderer/host'

/** The legacy route supplies scene inputs from its manager; the presentation never owns that manager. */
export function legacyLocalRendererHost(
  manager: KclManager
): LocalRendererHost {
  return {
    executionEvents: manager,
    executing: manager.isExecutingSignal,
    sceneGeneration: manager.engineSceneGenerationSignal,
    currentSceneGeneration: () => manager.execState.engineSceneGeneration,
    traceRun: () => resultRuns.get(manager.execState),
    selectionFilter: manager.selectionFilter,
    commands: manager.engineCommandManager,
    sceneInfra: manager.sceneInfra,
    settingsActor: manager.systemDeps.settings,
    artifacts: () => manager.artifactGraph,
    defaultPlanes: () => manager.rustContext.defaultPlanes,
    hasErrors: () => manager.hasErrors(),
    exportModel: (format, load) => {
      const settings = jsAppSettings(manager.systemDeps.settings)
      return load
        ? manager.rustContext.export(format, settings, undefined, load)
        : manager.rustContext.export(format, settings)
    },
    get captureThumbnail() {
      return manager.captureProjectThumbnail
    },
  }
}

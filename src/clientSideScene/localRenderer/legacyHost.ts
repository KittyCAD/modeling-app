import type { InteractionInputs } from '@src/lib/kcl/modeling/inputs'
import type { ModelingResults } from '@src/lib/kcl/execution/results'
import type { SceneInput } from '@src/lib/kcl/scene/controls'
import { jsAppSettings } from '@src/lib/settings/settingsUtils'
import type { LocalRendererHost } from '@src/clientSideScene/localRenderer/host'

/** The legacy route supplies scene inputs from its manager; the presentation never owns that manager. */
export function legacyLocalRendererHost(
  manager: Pick<InteractionInputs, 'engineCommandManager' | 'rustContext'> &
    Pick<SceneInput, 'sceneInfra' | 'selectionFilter'> &
    Pick<
      ModelingResults,
      | 'executionEvents'
      | 'artifactGraph'
      | 'diagnosticsSignal'
      | 'engineSceneGenerationSignal'
      | 'execState'
      | 'hasErrors'
      | 'isExecutingSignal'
      | 'path'
    >
): LocalRendererHost {
  return {
    filePath: () => manager.path,
    onDiagnosticsChanged: (listener) =>
      manager.diagnosticsSignal.subscribe(listener),
    executionEvents: manager.executionEvents,
    executing: manager.isExecutingSignal,
    sceneGeneration: manager.engineSceneGenerationSignal,
    currentSceneGeneration: () => manager.execState.engineSceneGeneration,
    selectionFilter: manager.selectionFilter,
    commands: manager.engineCommandManager,
    sceneInfra: manager.sceneInfra,
    settingsActor: manager.rustContext.settingsActor,
    artifacts: () => manager.artifactGraph,
    defaultView: () => manager.execState.namedViews?.batch.defaultView ?? {},
    defaultPlanes: () => manager.rustContext.defaultPlanes,
    hasErrors: () => manager.hasErrors(),
    exportModel: (format) =>
      manager.rustContext.export(
        format,
        jsAppSettings(manager.rustContext.settingsActor)
      ),
  }
}

import type { SourceRange } from '@src/lang/wasm'
import type { ModelingMachineEvent } from '@src/lib/kcl/modeling/interactionSession'
import { CamDebugSettingsView } from '@src/clientSideScene/ClientSideSceneView'
import { AstExplorer } from '@src/components/AstExplorer'
import { DebugArtifactGraph } from '@src/components/DebugArtifactGraph'
import { DebugSelections } from '@src/components/DebugSelections'
import { EngineCommands } from '@src/components/EngineCommands'
import { LocalPickingDebug } from '@src/components/LocalPickingDebug'
import type { ModelingResults } from '@src/lib/kcl/execution/results'
import type { SceneInput } from '@src/lib/kcl/scene/controls'
import { defaultSourceRange } from '@src/lang/sourceRange'
import type { AppCommandSystem } from '@src/lib/app'
import { useSignals } from '@preact/signals-react/runtime'
import { Suspense } from 'react'
import styles from './DebugContents.module.css'

export function DebugContents({
  model,
  commands,
  selection,
  send,
  ready = true,
}: {
  model: Parameters<typeof AstExplorer>[0]['model'] &
    Parameters<typeof DebugSelections>[0]['kclManager'] &
    Pick<SceneInput, 'sceneInfra'> &
    Pick<ModelingResults, 'execStateSignal'>
  commands: AppCommandSystem
  selection: SourceRange | undefined
  send: (event: ModelingMachineEvent) => void
  ready?: boolean
}) {
  useSignals()
  const { artifactGraph } = model.execStateSignal.value

  return (
    <section data-testid="debug-panel" className={styles.panel}>
      <div className="flex flex-col">
        <EngineCommands engine={model.engineCommandManager} />
        <CamDebugSettingsView
          commands={commands}
          sceneInfra={model.sceneInfra}
        />
        <LocalPickingDebug renderer={model.sceneInfra.localRenderer} />
        <Suspense fallback={null}>
          <AstExplorer
            model={model}
            range={selection ?? defaultSourceRange()}
            send={send}
            allowSceneActions={ready}
          />
          <DebugArtifactGraph graph={artifactGraph} />
          {ready && <DebugSelections kclManager={model} />}
        </Suspense>
      </div>
    </section>
  )
}

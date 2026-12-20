import { CamDebugSettingsView } from '@src/clientSideScene/ClientSideSceneView'
import { AstExplorer } from '@src/components/AstExplorer'
import { DebugArtifactGraph } from '@src/components/DebugArtifactGraph'
import { DebugSelections } from '@src/components/DebugSelections'
import { EngineCommands } from '@src/components/EngineCommands'
import { LocalPickingDebug } from '@src/components/LocalPickingDebug'
import type { useModelingContext } from '@src/hooks/useModelingContext'
import type { KclManager } from '@src/lang/KclManager'
import { defaultSourceRange } from '@src/lang/sourceRange'
import type { AppCommandSystem } from '@src/lib/app'
import { useSignals } from '@preact/signals-react/runtime'
import { Suspense } from 'react'
import styles from './DebugContents.module.css'

export function DebugContents({
  model,
  commands,
  state,
  send,
  ready = true,
}: {
  model: KclManager
  commands: AppCommandSystem
  state: ReturnType<typeof useModelingContext>['state']
  send: ReturnType<typeof useModelingContext>['send']
  ready?: boolean
}) {
  useSignals()
  const { artifactGraph } = model.execStateSignal.value
  const selection =
    state.context.selectionRanges.graphSelections[0]?.codeRef?.range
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

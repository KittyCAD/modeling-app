import { featureTreeParseNotice } from '@src/lib/featureTree/modelingDiagnostics'
import { useSignals } from '@preact/signals-react/runtime'
import { useCallback, useEffect, useMemo, useRef } from 'react'
import { resolveToCodeRef } from '@src/lang/queryAst'
import { ROOT_MODULE_ID, type SourceRange } from '@src/lang/wasm'
import {
  FeatureTreeContents,
  type FeatureTreeRowHost,
} from '@src/lib/featureTree/FeatureTreePane'
import { sendSelectionEvent } from '@src/lib/featureTree'
import type { ModelingFeatureTreeExecution } from '@src/lib/featureTree/modelingExecution'
import { bindModelingCommandFocus } from '@src/lib/kcl/machine/commandFocus'
import type { MachineModelingOwner } from '@src/lib/kcl/machine/host'
import type { ModelingBehaviorContext } from '@src/lib/kcl/modeling/behavior'
import fsZds from '@src/lib/fs-zds'
import { isOverlap } from '@src/lib/utils'

type FeatureTreeCapabilities = {
  reveal: NonNullable<ModelingBehaviorContext['revealSource']>
  files: NonNullable<ModelingBehaviorContext['featureTreeFiles']>
  openModeling: NonNullable<ModelingBehaviorContext['openModeling']>
}

/** The machine adapter lends row actions and selection from the view that owns the execution. */
export function ModelingFeatureTree({
  owner,
  execution,
  browser,
  capabilities,
  context,
}: {
  owner: MachineModelingOwner
  browser?: boolean
  execution: ModelingFeatureTreeExecution
  capabilities: FeatureTreeCapabilities
  context: ModelingBehaviorContext
}) {
  useSignals()
  const state = execution.value
  const snapshot = state.displayed?.sources
  const model = owner.model
  const modelingState = owner.modelingSnapshot.value
  const operations = state.operations
  const parse = featureTreeParseNotice(execution, capabilities.reveal)
  const selectOperation = useCallback(
    (sourceRange: SourceRange) => {
      if (execution.peek().readOnly || context.scene.peek() !== owner.scene)
        return
      sendSelectionEvent({
        sourceRange,
        kclManager: model,
        modelingSend: owner.scene.sceneInfra.modelingSend,
      })
    },
    [context.scene, execution, model, owner.scene]
  )

  const revealSource = useCallback<FeatureTreeRowHost['revealSource']>(
    async ({ moduleId, localRange, importedRange }) => {
      const displayed = execution.peek().displayed
      if (!snapshot || !displayed || displayed.sources !== snapshot) return
      const module = displayed.result.filenames[moduleId]
      const path =
        moduleId === ROOT_MODULE_ID
          ? snapshot.src
          : module?.type === 'Local' && module.value
      if (!path) return
      const source = snapshot.files.get(fsZds.join(path))
      if (!source) return
      return capabilities.reveal({
        path: moduleId === ROOT_MODULE_ID ? undefined : path,
        range:
          moduleId === ROOT_MODULE_ID
            ? localRange
            : importedRange[2] === moduleId
              ? importedRange
              : [0, 0, moduleId],
        source: new TextDecoder().decode(source),
        isCurrent: () =>
          !context.editor.signal.aborted &&
          context.scene.value === owner.scene &&
          execution.value.displayed === displayed,
      })
    },
    [capabilities, context, execution, owner.scene, snapshot]
  )
  const rowHost: FeatureTreeRowHost = {
    fileOperations: capabilities.files,
    openModeling: capabilities.openModeling,
    revealSource,
    isOperationSelected: (item) =>
      !state.readOnly &&
      'sourceRange' in item &&
      modelingState.context.selectionRanges.graphSelections.some(
        (selection) => {
          const ref = resolveToCodeRef(selection, model.artifactGraph)?.codeRef
          return (
            ref &&
            ref.range[2] === item.sourceRange[2] &&
            isOverlap(ref.range, item.sourceRange)
          )
        }
      ),
  }
  const systemDeps = useMemo(
    () => ({
      kclManager: model,
      sceneInfra: owner.scene.sceneInfra,
      sceneEntitiesManager: model.sceneEntitiesManager,
      rustContext: owner.rust,
      commandBarActor: owner.commands.actor,
    }),
    [model, owner]
  )

  const element = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (element.current)
      return bindModelingCommandFocus(
        element.current,
        owner.commandSource,
        () => !owner.commands.actor.getSnapshot().matches('Closed')
      )
  }, [owner])

  return (
    <div
      ref={element}
      className="relative flex min-h-0 min-w-0 flex-1 flex-col [&>div]:flex-1"
    >
      {state.error && !parse && (
        <p role="status" className="p-2 text-sm">
          {state.error.message}
        </p>
      )}
      <FeatureTreeContents
        browser={browser}
        browserArtifactGraph={state.displayed?.result.artifactGraph}
        model={{ operations, code: state.code, readOnly: state.readOnly }}
        operations={operations}
        running={state.running}
        hasParseErrors={!!parse}
        parseMessage={parse?.message}
        showError={parse?.showError}
        quickFix={parse?.quickFix}
        hasUnrenderedChanges={state.stale && !state.running && !state.error}
        disablePlanes={state.readOnly}
        renderModel={context.render}
        liveLatestOperationKey={null}
        rowHost={rowHost}
        systemDeps={systemDeps}
        modelingActor={owner.actor}
        modelingState={modelingState}
        modelingSend={owner.scene.sceneInfra.modelingSend}
        engineCommandManager={model.engineCommandManager}
        selectOperation={selectOperation}
        editorSelection={model.editorState.selection}
      />
    </div>
  )
}

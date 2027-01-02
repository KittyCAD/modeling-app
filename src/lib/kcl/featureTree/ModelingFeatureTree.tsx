import { featureTreeParseNotice } from '@src/lib/kcl/featureTree/modelingDiagnostics'
import { useSignals } from '@preact/signals-react/runtime'
import { useCallback, useEffect, useMemo, useRef } from 'react'
import { sourceRangeToUtf16, toUtf8 } from '@src/lang/errors'
import { codeCursor } from '@src/lib/kcl/machine/codeSketch'
import { rangesOverlap } from '@src/lib/kcl/selection/correspondence'
import { resolveToCodeRef } from '@src/lang/queryAst'
import { ROOT_MODULE_ID, type SourceRange } from '@src/lang/wasm'
import {
  FeatureTreeContents,
  type FeatureTreeRowHost,
} from '@src/lib/kcl/featureTree/FeatureTreePane'
import {
  featureTreeSelectionRange,
  sendSelectionEvent,
} from '@src/lib/kcl/featureTree'
import type { ModelingFeatureTreeProps } from '@src/lib/kcl/featureTree/editorView'
import type { MachineModelingOwner } from '@src/lib/kcl/machine/host'
import type { ModelingBehaviorContext } from '@src/lib/kcl/modeling/behavior'
import fsZds from '@src/lib/fs-zds'
import { isOverlap } from '@src/lib/utils'

/** The machine adapter lends row actions and selection from the view that owns the execution. */
export function ModelingFeatureTree({
  owner,
  execution,
  fileOperations,
  openModeling,
  revealSource: navigate,
  context,
}: {
  owner: MachineModelingOwner
  revealSource: NonNullable<ModelingBehaviorContext['revealSource']>
  context: ModelingBehaviorContext
} & ModelingFeatureTreeProps) {
  useSignals()
  const state = execution.value
  const snapshot = state.displayed?.sources
  const model = owner.model
  const modelingState = owner.modelingSnapshot.value
  const codeView = context.view.codeView.value
  const doc = codeView?.state.doc
  const selection =
    codeView?.plugin(codeCursor)?.offset.value !== undefined
      ? codeView.state.selection.main
      : undefined
  const codeRange = useMemo(
    () =>
      selection && doc
        ? toUtf8([selection.from, selection.to, ROOT_MODULE_ID], doc.toString())
        : undefined,
    [selection, doc]
  )
  const operations = state.operations
  const parse = featureTreeParseNotice(execution, navigate)
  const selectOperation = useCallback(
    (sourceRange: SourceRange) => {
      if (execution.peek().readOnly || context.scene.peek() !== owner.scene)
        return
      sendSelectionEvent({
        sourceRange,
        kclManager: model,
        modelingSend: owner.scene.sceneInfra.modelingSend,
        currentSelection: owner.actor.getSnapshot().context.selectionRanges,
      })
      const code = context.view.codeView.peek()
      const source = execution.peek().code
      if (
        !code ||
        model.isShiftDown ||
        sourceRange[2] !== ROOT_MODULE_ID ||
        !code.state.doc.eq(code.state.toText(source))
      )
        return

      // Rust counts bytes. CodeMirror counts UTF-16 units and treats CRLF as one line break.
      const [from] = sourceRangeToUtf16(sourceRange, source)
      code.dispatch({
        selection: { anchor: code.state.toText(source.slice(0, from)).length },
        scrollIntoView: true,
      })
    },
    [context.scene, context.view, execution, model, owner.actor, owner.scene]
  )

  const revealSource = useCallback<FeatureTreeRowHost['revealSource']>(
    async (range) => {
      const moduleId = range[2]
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
      return navigate({
        path: moduleId === ROOT_MODULE_ID ? undefined : path,
        range,
        source: new TextDecoder().decode(source),
        isCurrent: () =>
          !context.editor.signal.aborted &&
          context.scene.value === owner.scene &&
          execution.value.displayed === displayed,
      })
    },
    [navigate, context, execution, owner.scene, snapshot]
  )
  const rowHost: FeatureTreeRowHost = {
    fileOperations,
    openModeling,
    revealSource,
    isOperationSelected: (item) =>
      !state.readOnly &&
      'sourceRange' in item &&
      (codeRange
        ? rangesOverlap(codeRange, item.sourceRange)
        : modelingState.context.selectionRanges.graphSelections.some(
            (selection) => {
              const ref = resolveToCodeRef(
                selection,
                model.artifactGraph
              )?.codeRef
              if (!ref) return false
              const range = featureTreeSelectionRange(ref)
              return (
                range[2] === item.sourceRange[2] &&
                isOverlap(range, item.sourceRange)
              )
            }
          )),
  }
  const systemDeps = useMemo(
    () => ({
      kclManager: model,
      sceneInfra: owner.scene.sceneInfra,
      sceneEntitiesManager: model.sceneEntitiesManager,
      rustContext: owner.rust,
      commandBarActor: owner.commands.actor,
      activateEditSource: () => {
        if (
          context.scene.peek() !== owner.scene ||
          owner.actor.getSnapshot().status !== 'active'
        )
          return false
        owner.commandSource.activate()
        return true
      },
    }),
    [context.scene, model, owner]
  )

  const element = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (element.current) return owner.attachCommandFocus(element.current)
  }, [owner])

  return (
    <div
      ref={element}
      className="relative flex min-h-0 min-w-0 flex-1 flex-col [&>div]:flex-1"
    >
      <FeatureTreeContents
        program={state.program}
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

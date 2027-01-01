import { featureTreeParseNotice } from '@src/lib/kcl/featureTree/modelingDiagnostics'
import { useSignals } from '@preact/signals-react/runtime'
import {
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { AreaPresentationContext } from '@src/lib/workspaces/AreaPresentationContext'
import { sourceRangeToUtf16 } from '@src/lang/errors'
import { codeCursor } from '@src/lib/kcl/machine/codeSketch'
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
import { isErr } from '@src/lib/trap'
import { prepareToEditFunctionCall } from '@src/lib/operations'
import { sourceRangesEqual } from '@src/lang/sourceRange'
import type { Selections } from '@src/machines/modelingSharedTypes'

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
  const cursor = context.view.codeView.value?.plugin(codeCursor)?.offset.value
  const [selectedSource, setSelectedSource] = useState<{
    range: SourceRange
    code: string
    selection: Selections
  } | null>(null)
  const operations = state.operations
  const parse = featureTreeParseNotice(execution, navigate)
  const clearSelection = useCallback(() => {
    owner.scene.sceneInfra.modelingSend({
      type: 'Set selection',
      data: {
        selectionType: 'completeSelection',
        selection: { graphSelections: [], otherSelections: [] },
      },
    })
    setSelectedSource(null)
  }, [owner.scene])
  const selectOperation = useCallback(
    (sourceRange: SourceRange, sourceOnly = false) => {
      if (execution.peek().readOnly || context.scene.peek() !== owner.scene)
        return
      if (sourceOnly && model.isShiftDown) return
      if (sourceOnly) {
        clearSelection()
        setSelectedSource({
          range: sourceRange,
          code: execution.peek().code,
          selection: owner.actor.getSnapshot().context.selectionRanges,
        })
      } else {
        setSelectedSource(null)
        sendSelectionEvent({
          sourceRange,
          kclManager: model,
          modelingSend: owner.scene.sceneInfra.modelingSend,
          currentSelection: owner.actor.getSnapshot().context.selectionRanges,
        })
      }
      const code = context.view.codeView.peek()
      const cursorPlugin = code?.plugin(codeCursor)
      if (sourceOnly && cursorPlugin) cursorPlugin.offset.value = undefined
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
    [
      clearSelection,
      context.scene,
      context.view,
      execution,
      model,
      owner.actor,
      owner.scene,
    ]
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
  const selection = modelingState.context.selectionRanges
  const activeSource =
    selectedSource?.code === state.code &&
    selectedSource.selection === selection &&
    !selection.graphSelections.length &&
    !selection.otherSelections.length
      ? selectedSource.range
      : undefined
  const { projectReadOnly } = useContext(AreaPresentationContext)
  const canEditCall =
    !projectReadOnly &&
    !context.editor.readOnly.value &&
    (!owner.preview.value || !!context.previewTools?.value)
  // A prepared command can outlive the render which opened the dialog.
  const editAllowed = useRef(canEditCall)
  useLayoutEffect(() => {
    editAllowed.current = canEditCall
  }, [canEditCall])
  const editFunctionCall: NonNullable<
    FeatureTreeRowHost['editFunctionCall']
  > = async (operation) => {
    const commands = owner.commands.actor
    const snapshot = commands.getSnapshot()
    const current = snapshot.context.selectedCommand
    // An unsupported second call must not leave Submit editing the first.
    if (
      current?.name === 'Edit Function Call' &&
      current.machineActor === owner.actor &&
      !snapshot.matches('Checking Arguments for Dialog')
    ) {
      commands.send({ type: 'Close' })
    }
    if (!commands.getSnapshot().matches('Closed')) {
      return Promise.reject(
        new Error('Finish the current command before editing a function call.')
      )
    }
    const edit = await prepareToEditFunctionCall({
      operation,
      kclManager: model,
      owningView: {
        editor: context.editor,
        render: context.render,
        isCurrent: () =>
          editAllowed.current &&
          !execution.peek().readOnly &&
          context.scene.peek() === owner.scene &&
          owner.actor.getSnapshot().status === 'active',
      },
    })
    if (isErr(edit)) return Promise.reject(edit)
    if (!commands.getSnapshot().matches('Closed')) return
    openModeling?.()
    // A visible pane may be locked to another file. Give the workspace a
    // frame to reattach this scene before claiming the shared command.
    if (!owner.scene.element.isConnected) {
      await new Promise(requestAnimationFrame)
      if (!commands.getSnapshot().matches('Closed')) return
      if (
        !owner.scene.element.isConnected ||
        context.scene.peek() !== owner.scene
      )
        return Promise.reject(
          new Error('Open the Modeling pane for this file to edit the call.')
        )
    }
    commands.send({ type: 'Open' })
    commands.send({
      type: 'Select command',
      data: {
        command: { ...edit.command, machineActor: owner.actor },
        argDefaultValues: edit.argDefaultValues,
      },
    })
  }
  const rowHost: FeatureTreeRowHost = {
    fileOperations,
    openModeling,
    revealSource,
    clearSelection,
    editFunctionCall: canEditCall ? editFunctionCall : undefined,
    isOperationSelected: (item, sourceOnly) => {
      if (state.readOnly || !('sourceRange' in item)) return false
      const range = item.sourceRange
      if (cursor !== undefined)
        return (
          range[2] === ROOT_MODULE_ID && range[0] <= cursor && cursor < range[1]
        )
      if (activeSource)
        return (
          item.type === 'GroupBegin' &&
          item.group.type === 'FunctionCall' &&
          sourceRangesEqual(activeSource, range)
        )
      // A moved call can occupy the old range of a different selected artifact.
      if (sourceOnly) return false
      return selection.graphSelections.some((pick) => {
        const ref = resolveToCodeRef(pick, model.artifactGraph)?.codeRef
        if (!ref) return false
        const selected = featureTreeSelectionRange(ref)
        return selected[2] === range[2] && isOverlap(selected, range)
      })
    },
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

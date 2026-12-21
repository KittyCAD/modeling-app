import {
  findKeymapItemForCommand,
  keymapKeystrokesDisplay,
} from '@src/registry/contracts/keymap'
import {
  KCL_RENDER_COMMAND,
  KCL_RENDER_SCOPE,
} from '@src/lib/kcl/registry/renderCommands'
import usePlatform from '@src/hooks/usePlatform'
import { featureTreeParseNotice } from '@src/lib/kcl/featureTree/modelingDiagnostics'
import { useSignals } from '@preact/signals-react/runtime'
import { useCallback, useEffect, useMemo, useRef } from 'react'
import { sourceRangeToUtf16 } from '@src/lang/errors'
import { codeCursor } from '@src/lib/kcl/machine/codeSketch'
import { resolveToCodeRef } from '@src/lang/queryAst'
import { ROOT_MODULE_ID, type SourceRange } from '@src/lang/wasm'
import {
  FeatureTreeContents,
  getImportedFeatureTreeSourcePath,
  type FeatureTreeRowHost,
  type SystemDeps,
} from '@src/lib/kcl/featureTree/FeatureTreePane'
import { sendSelectionEvent } from '@src/lib/kcl/featureTree'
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
  owner: Pick<
    MachineModelingOwner,
    | 'tree'
    | 'signal'
    | 'scene'
    | 'attachCommandFocus'
    | 'keymapTree'
    | 'keymapScopes'
  > & {
    model: SystemDeps['kclManager'] &
      Pick<
        MachineModelingOwner['model'],
        'isShiftDown' | 'engineCommandManager'
      >
    commands: Pick<MachineModelingOwner['commands'], 'actor'>
    commandSource: Pick<MachineModelingOwner['commandSource'], 'activate'>
  }
  revealSource: NonNullable<ModelingBehaviorContext['revealSource']>
  context: Pick<ModelingBehaviorContext, 'scene' | 'render'> & {
    editor: Pick<ModelingBehaviorContext['editor'], 'signal'>
    view: Pick<ModelingBehaviorContext['view'], 'codeView'>
  }
} & ModelingFeatureTreeProps) {
  useSignals()
  const platform = usePlatform()
  const state = execution.value
  const snapshot = state.displayed?.sources
  const model = owner.model
  const { tree } = owner
  const cursor = context.view.codeView.value?.plugin(codeCursor)?.offset.value
  const operations = state.operations
  const parse = featureTreeParseNotice(execution, navigate)
  const selectOperation = useCallback(
    (sourceRange: SourceRange) => {
      if (execution.peek().readOnly || context.scene.peek() !== owner.scene)
        return
      sendSelectionEvent({
        sourceRange,
        kclManager: model,
        select: tree.select,
        currentSelection: tree.selection.peek(),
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
    [context.scene, context.view, execution, model, tree, owner.scene]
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
          : getImportedFeatureTreeSourcePath(module, snapshot.src)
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
      (cursor !== undefined
        ? item.sourceRange[2] === ROOT_MODULE_ID &&
          item.sourceRange[0] <= cursor &&
          cursor < item.sourceRange[1]
        : tree.selection.value.graphSelections.some((selection) => {
            const ref = resolveToCodeRef(
              selection,
              model.artifactGraph
            )?.codeRef
            return (
              ref &&
              ref.range[2] === item.sourceRange[2] &&
              isOverlap(ref.range, item.sourceRange)
            )
          })),
  }
  const systemDeps = useMemo(
    () => ({
      kclManager: model,

      commandBarActor: owner.commands.actor,
      activateEditSource: () => {
        if (context.scene.peek() !== owner.scene || owner.signal.aborted)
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
      {state.error && !parse && (
        <p role="status" className="p-2 text-sm">
          {state.error.message}
        </p>
      )}
      <FeatureTreeContents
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
        renderHotkey={keymapKeystrokesDisplay(
          findKeymapItemForCommand(
            owner.keymapTree.value,
            KCL_RENDER_COMMAND,
            [KCL_RENDER_SCOPE],
            owner.keymapScopes.value
          )?.keystrokes,
          platform
        )}
        liveLatestOperationKey={null}
        rowHost={rowHost}
        systemDeps={systemDeps}
        actions={tree}
        engineCommandManager={model.engineCommandManager}
        selectOperation={selectOperation}
        editorSelection={model.source.editorState.selection}
      />
    </div>
  )
}

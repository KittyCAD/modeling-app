import type { Editor } from '@src/lib/editors/registry/contract'
import { isolateHistory } from '@codemirror/commands'
import type { ModelingCmd, UnitLength } from '@kittycad/lib'
import type { WarningLevel } from '@rust/kcl-lib/bindings/WarningLevel'
import { changeExperimentalFeatures, changeDefaultUnits } from '@src/lang/wasm'
import { buildMinimalDocumentChange } from '@src/lib/minimalDocumentChange'
import type { ModelingViewContext } from '@src/lib/kcl/registry/contract'
import { isSameView } from '@src/lib/kcl/namedViews/activation'
import { isErr } from '@src/lib/trap'
import { uuidv4 } from '@src/lib/utils'

/** Geometry queries address the displayed execution, which can remain valid after working-text edits. */
export function boundSceneCommands(
  context: Pick<ModelingViewContext, 'executor' | 'session' | 'activeNamedView'>
) {
  const { editor } = context.executor
  const scene = context.session.resource.value
  const model = scene?.selection.model.value
  const namedView = context.activeNamedView.value
  const current = () =>
    !!scene &&
    !!model &&
    !editor.signal.aborted &&
    context.session.resource.peek() === scene &&
    scene.selection.model.peek() === model &&
    isSameView(context.activeNamedView.peek(), namedView) &&
    scene.isConnected() &&
    !scene.runtime.executing.peek() &&
    !scene.runtime.failed.peek()

  const sendModelingCommand = async (
    command: ModelingCmd
  ): Promise<unknown> => {
    if (!current() || !scene)
      return new Error(
        'The model changed. Wait for execution to finish and try again.'
      )
    const response = await scene.commands.sendSceneCommand({
      type: 'modeling_cmd_req',
      cmd_id: uuidv4(),
      cmd: command,
    })
    return current()
      ? response
      : new Error('The model changed before the request completed.')
  }
  return { sendModelingCommand, isCurrentExecution: current }
}

export async function setViewFileUnits(
  context: Pick<
    ModelingViewContext,
    'executor' | 'wasm' | 'render' | 'preview'
  >,
  unit: UnitLength
): Promise<Error | undefined> {
  const { editor } = context.executor
  const before = editor.contents.peek()
  const source = editor.src.peek()
  const wasm = await context.wasm
  if (
    editor.signal.aborted ||
    editor.readOnly.peek() ||
    context.preview?.peek()
  )
    return new Error('The editor is closed or read-only.')
  if (editor.contents.peek() !== before || editor.src.peek() !== source)
    return new Error(
      'The source changed before units could be updated. Try again.'
    )
  const next = changeDefaultUnits(before, unit, wasm)
  if (isErr(next)) return next
  const changes = buildMinimalDocumentChange(before, next)
  if (changes) {
    editor.dispatch({ changes })
    await context.render()
  }
  return undefined
}

/** Update the canonical editor so history, shared executors, and sibling views see the same file setting. */
export async function setViewExperimentalFeatures(
  editor: Editor,
  context: Pick<ModelingViewContext, 'wasm' | 'render'>,
  level: WarningLevel
): Promise<Error | undefined> {
  const before = editor.contents.peek()
  const source = editor.src.peek()
  const wasm = await context.wasm
  if (editor.signal.aborted || editor.readOnly.peek())
    return new Error('The editor is closed or read-only.')
  if (editor.contents.peek() !== before || editor.src.peek() !== source)
    return new Error(
      'The source changed before experimental features could be updated. Try again.'
    )
  const next = changeExperimentalFeatures(before, level, wasm)
  if (isErr(next)) return next
  const changes = buildMinimalDocumentChange(before, next)
  if (changes) {
    editor.dispatch({ changes, annotations: isolateHistory.of('full') })
    await context.render()
  }
  return undefined
}

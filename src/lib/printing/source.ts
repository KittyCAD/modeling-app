import path from 'path'
import type { ModelingViewContext } from '@src/lib/kcl/registry/contract'
import { uuidv4 } from '@src/lib/utils'
import type { Source } from '@src/lib/printing/part'

export function viewSource(
  view: ModelingViewContext,
  active: () => boolean
): Source | undefined {
  const { editor, output } = view.executor
  const scene = view.session.resource.value
  const model = scene?.selection.model.value
  if (!scene || !model) return
  const selection = view.selection.items.value
  const revision = scene.runtime.executionRevision.value
  const current = () => {
    const state = view.viewExecution.state.value
    const run = output.value
    return (
      active() &&
      !editor.signal.aborted &&
      !view.preview?.value &&
      view.session.resource.value === scene &&
      scene.selection.model.value === model &&
      view.selection.items.value === selection &&
      scene.isConnected() &&
      !state.running &&
      !state.stale &&
      !state.error &&
      !run.running &&
      !run.errors['kcl.execution'] &&
      !scene.runtime.executing.value &&
      !scene.runtime.failed.value &&
      scene.runtime.executionRevision.value === revision &&
      editor.contents.value === run.contents &&
      (editor.src.value ?? '') === run.src
    )
  }
  if (!current()) return
  return {
    current,
    name: path.basename(editor.src.value ?? '') || 'Model',
    selected: selection.flatMap((item) =>
      item.kind === 'model' && item.value.model === model
        ? [item.value.reference]
        : []
    ),
    send: (cmd) =>
      scene.commands.sendSceneCommand(
        { type: 'modeling_cmd_req', cmd_id: uuidv4(), cmd },
        true
      ),
  }
}

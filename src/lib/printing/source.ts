import type { EntityReference } from '@kittycad/lib'
import type { VariableMap } from '@src/lang/wasm'
import type { ModelingViewContext } from '@src/lib/kcl/registry/contract'
import type { Source } from '@src/lib/printing/part'
import { uuidv4 } from '@src/lib/utils'
import path from 'path'

// The Modeling area can reconnect when Studio switches workspaces. Engine IDs
// belong to a single execution. Only a named solid in the unchanged editor can
// be matched across that boundary.
export function selectedName(variables: VariableMap, ref: EntityReference) {
  const face =
    ref.type === 'face'
      ? ref.face_id
      : ref.type === 'edge' || ref.type === 'vertex'
        ? ref.side_faces[0]
        : undefined
  let found: { id: string; name: string } | undefined
  for (const [name, item] of Object.entries(variables)) {
    if (item?.type !== 'Solid') continue
    const body = item.value
    const matches =
      ref.type === 'solid3d'
        ? body.id === ref.solid3d_id || body.artifactId === ref.solid3d_id
        : face &&
          (body.startCapId === face ||
            body.endCapId === face ||
            body.value.some((surface) => surface.faceId === face))
    if (!matches) continue
    if (found && found.id !== body.id) return
    found = { id: body.id, name }
  }
  return found?.name
}

export function printSelection(view?: ModelingViewContext) {
  if (!view) return
  const source = viewSource(view, () => true)
  const scene = view.session.resource.value
  if (!scene || source?.selected.length !== 1) return
  const name = selectedName(
    scene.runtime.state.value.variables,
    source.selected[0]
  )
  if (!name) return
  const { editor } = view.executor
  return {
    editor,
    path: editor.src.value,
    contents: editor.contents.value,
    name,
  }
}

export function viewSource(
  view: ModelingViewContext,
  active: () => boolean,
  initial?: ReturnType<typeof printSelection>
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
  const names = new Map<string, string>()
  const variables = scene.runtime.state.value.variables
  for (const [name, item] of Object.entries(variables)) {
    if (item?.type === 'Solid') names.set(item.value.id, name)
  }
  const selected = selection.flatMap((item) =>
    item.kind === 'model' && item.value.model === model
      ? [item.value.reference]
      : []
  )
  // A Feature Tree sweep references its KCL artifact. export3d accepts
  // the visible engine body ID, which can differ even in the same scene.
  for (const [index, ref] of selected.entries()) {
    if (ref.type !== 'solid3d' || names.has(ref.solid3d_id)) continue
    const name = selectedName(variables, ref)
    const item = name && variables[name]
    if (item && item.type === 'Solid')
      selected[index] = { type: 'solid3d', solid3d_id: item.value.id }
  }
  if (
    !selection.length &&
    initial?.editor === editor &&
    initial.path === editor.src.value &&
    initial.contents === editor.contents.value
  ) {
    const item = variables[initial.name]
    if (item?.type === 'Solid')
      selected.push({ type: 'solid3d', solid3d_id: item.value.id })
  }
  return {
    current,
    name: path.basename(editor.src.value ?? '') || 'Model',
    names,
    selected,
    send: (cmd) =>
      scene.commands.sendSceneCommand(
        { type: 'modeling_cmd_req', cmd_id: uuidv4(), cmd },
        true
      ),
  }
}

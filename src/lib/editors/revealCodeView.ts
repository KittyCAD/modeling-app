import type { Editor, EditorsService } from '@src/lib/editors/registry/contract'
import { waitForCodeView } from '@src/lib/editors/waitForCodeView'
import { isErr } from '@src/lib/trap'

export async function revealCodeView(
  editors: EditorsService,
  target: Editor,
  request: AbortSignal,
  opening = editors.openingFor(target)
) {
  const signal = AbortSignal.any([request, target.signal])
  if (signal.aborted) return
  // Project Workspaces share the document's primary group across Areas.
  // Standalone tabs each display one selection, so preserve other selections.
  const existing = opening
    ? editors
        .areaGroupsForProject(opening)
        .find((group) => group.editor === target)
    : editors.areaGroups
        .peek()
        .find(
          (group) =>
            group.editor === target &&
            editors.areaState(group).peek().selected?.id === 'editors.code'
        )
  const instance = existing ?? editors.createAreaGroup(target, 'editors.code')
  if (isErr(instance)) return instance
  if (signal.aborted) return
  if (opening) {
    editors.bindArea?.(instance, 'editors.code')
    editors.revealArea(instance.id, 'editors.code')
  } else editors.revealArea(instance.id)
  const binding = editors.observeBinding?.(instance, 'editors.code')
  return waitForCodeView(editors, instance, signal, () =>
    opening
      ? editors.areaGroupsForProject(opening).includes(instance) &&
        binding?.value?.type !== 'error'
      : editors.areaState(instance).value.selected?.id === 'editors.code'
  )
}

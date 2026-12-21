import { getSelectedSketchTarget, resolveToCodeRef } from '@src/lang/queryAst'
import { visiblePatternArrayBinding } from '@src/lang/modifyAst/legacySketchFace'
import { ROOT_MODULE_ID } from '@src/lang/wasm'
import fsZds from '@src/lib/fs-zds'
import type { MachineModelingOwner } from '@src/lib/kcl/machine/host'
import type {
  ModelingBehaviorContext,
  ModelingSelectionActions,
} from '@src/lib/kcl/modeling/behavior'
import { selectSketchPlane } from '@src/lib/selectSketchPlane'

export function modelingSelectionActions(
  owner: MachineModelingOwner,
  context: ModelingBehaviorContext
): ModelingSelectionActions {
  const scene = owner.scene
  const snapshot = scene.runtime.sources.value
  const model = scene.selection.model.value
  const state = owner.modelingSnapshot.value
  const selection = state.context.selectionRanges
  const graph = scene.runtime.state.value.artifactGraph
  const isCurrent = () =>
    !context.preview?.value &&
    context.scene.value === scene &&
    !context.editor.signal.aborted &&
    !context.sourceRunning.value &&
    !scene.runtime.executing.value &&
    !scene.runtime.failed.value &&
    snapshot !== undefined &&
    model !== null &&
    scene.runtime.sources.value === snapshot &&
    scene.selection.model.value === model
  if (!isCurrent() || !snapshot || scene.selection.dialogOpen.value) return {}

  const actions: ModelingSelectionActions = {}
  const revealSource = context.revealSource
  if (revealSource) {
    for (const item of selection.graphSelections) {
      const range = resolveToCodeRef(item, graph)?.codeRef.range
      if (!range) continue
      const module = scene.runtime.state.value.filenames[range[2]]
      const path =
        range[2] === ROOT_MODULE_ID
          ? snapshot.src
          : module?.type === 'Local' && module.value
      if (!path) continue
      const normalizedPath = fsZds.join(path)
      const bytes = snapshot.files.get(normalizedPath)
      if (!bytes) continue
      actions.revealSource = () =>
        revealSource({
          path: range[2] === ROOT_MODULE_ID ? undefined : normalizedPath,
          range,
          source: new TextDecoder().decode(bytes),
          isCurrent,
        })
      break
    }
  }

  const plane = getSelectedSketchTarget(selection)
  const implicitFace =
    plane &&
    scene.machineInput?.manager.implicitFieldEnabled() &&
    selection.graphSelections.some(
      ({ entityRef }) =>
        entityRef?.type === 'face' && entityRef.face_id === plane
    )
  const enterSketch = () =>
    owner.commandDefinitions.value.find(
      (command) =>
        command.groupId === 'modeling' && command.name === 'Enter sketch'
    )
  const hasSketchSupport = () => {
    if (!implicitFace) return true
    const support =
      scene.sceneInfra?.localRenderer?.getImplicitSketchSupport(plane)
    if (!support) return false
    const pattern = support.patternCap?.pattern
    return (
      !pattern ||
      pattern.codeRef.range[2] === ROOT_MODULE_ID ||
      visiblePatternArrayBinding(
        scene.runtime.state.value.variables,
        pattern
      ) !== undefined
    )
  }
  const canStartSketch = () =>
    !context.editor.readOnly.value &&
    !scene.selection.dialogOpen.value &&
    !scene.selection.internalPicking.value &&
    // A visible implicit face can have an identity without an editable frame.
    hasSketchSupport() &&
    owner.modelingSnapshot.value.matches('idle')
  const command = enterSketch()
  if (plane && command && !command.disabled && canStartSketch()) {
    actions.startSketch = () => {
      if (
        !isCurrent() ||
        !canStartSketch() ||
        getSelectedSketchTarget(
          owner.modelingSnapshot.value.context.selectionRanges
        ) !== plane
      )
        return
      const currentCommand = enterSketch()
      if (!currentCommand || currentCommand.disabled) return
      currentCommand.onSubmit({
        forceNewSketch: true,
        keepDefaultPlaneVisibility: true,
      })
      if (owner.actor.getSnapshot().matches('Sketch no face'))
        selectSketchPlane(plane, owner.model)
    }
  }
  return actions
}

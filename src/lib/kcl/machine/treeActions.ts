import type { FeatureTreeActions } from '@src/lib/kcl/featureTree/actions'
import type { ModelingMachineEvent } from '@src/lib/kcl/modeling/interactionSession'

/** Scene picks obey the view's input guard. Edits use the originating session. */
export function treeActions(
  signals: Pick<
    FeatureTreeActions,
    'selection' | 'pickingPlane' | 'visibility'
  >,
  input: (event: ModelingMachineEvent) => void,
  send: (event: ModelingMachineEvent) => void,
  deleteOperation: FeatureTreeActions['deleteOperation']
): FeatureTreeActions {
  const pickPlane = (id: string) =>
    input({ type: 'Select sketch solve plane', data: id })
  return {
    selection: signals.selection,
    deleteOperation,
    select: (data) => input({ type: 'Set selection', data }),
    hide: (objects = signals.selection.peek()) =>
      send({ type: 'Hide', data: { objects } }),
    deleteObjects: (objects) => send({ type: 'Delete', data: { objects } }),
    pickingPlane: signals.pickingPlane,
    pickPlane,
    startSketch: (id) => {
      input({ type: 'Enter sketch', data: { forceNewSketch: true } })
      pickPlane(id)
    },
    editSketch: (artifactId) =>
      send({ type: 'Edit sketch solve', data: { artifactId } }),
    visibility: signals.visibility,
    togglePlane: (planeId, planeKey) =>
      input({ type: 'Toggle default plane visibility', planeId, planeKey }),
  }
}

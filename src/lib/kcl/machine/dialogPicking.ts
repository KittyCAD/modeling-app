import { computed } from '@preact/signals-core'
import {
  filterDialogSelection,
  type SelectionArgument,
} from '@src/components/ModelingDialog/arguments'
import { resolveToCodeRef } from '@src/lang/queryAst'
import { engineTopologyFallbackFromReference } from '@src/lib/selections'
import type { MachineModelingOwner } from '@src/lib/kcl/machine/host'
import type {
  PickingArgument,
  SceneSelection,
} from '@src/lib/kcl/scene/selection'
import { defaultSelectionFilter } from '@src/lib/selectionFilterUtils'

/** Linked views offer targets through the same argument filter used by the legacy form and machine selection. */
export function machineDialogPicking(
  owner: Pick<MachineModelingOwner, 'applyCodeSelection'> & {
    results: Pick<MachineModelingOwner['results'], 'artifactGraph' | 'ast'>
    scene: Pick<MachineModelingOwner['scene'], 'selection'>
    actor: Pick<MachineModelingOwner['actor'], 'selection'>
  },
  field: { name: string; arg: SelectionArgument }
): PickingArgument {
  const { name, arg } = field
  const selection = (values: readonly SceneSelection[]) => ({
    graphSelections: values.map(({ reference }) => ({
      entityRef: reference,
      ...resolveToCodeRef(
        { entityRef: reference },
        owner.results.artifactGraph
      ),
      engineTopologyFallback: engineTopologyFallbackFromReference(reference),
    })),
    otherSelections: [],
  })
  return {
    id: name,
    filter: arg.selectionFilter ?? defaultSelectionFilter,
    multiple: arg.multiple,
    value: computed(() => {
      const model = owner.scene.selection.model.value
      return model
        ? owner.actor.selection.value.graphSelections.flatMap((item) =>
            item.entityRef ? [{ reference: item.entityRef, model }] : []
          )
        : []
    }),
    accepts: (reference) => {
      const model = owner.scene.selection.model.peek()
      return (
        !!model &&
        !!filterDialogSelection(
          selection([{ model, reference }]),
          arg,
          owner.results.ast,
          owner.results.artifactGraph
        ).graphSelections.length
      )
    },
    setValue: (values) => {
      if (
        values.some(
          (value) => value.model !== owner.scene.selection.model.peek()
        )
      )
        return
      const next = filterDialogSelection(
        selection(arg.multiple ? values : values.slice(0, 1)),
        arg,
        owner.results.ast,
        owner.results.artifactGraph
      )
      owner.applyCodeSelection(next)
    },
  }
}

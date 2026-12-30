import type { EntityReference } from '@kittycad/lib'
import {
  computed,
  effect,
  type ReadonlySignal,
  signal,
} from '@preact/signals-core'
import type { Subscription } from '@src/lib/engineConnection/utils'
import type { ModelingResults } from '@src/lib/kcl/execution/results'
import type { SceneInput } from '@src/lib/kcl/modeling/interaction'
import type { InteractionInputs } from '@src/lib/kcl/modeling/inputs'
import type {
  ActiveSelectionItem,
  SelectionSource,
} from '@src/lib/kcl/modeling/selection'
import type { ModelingSession } from '@src/lib/kcl/modeling/sessionController'
import type { SceneInput as SceneControls } from '@src/lib/kcl/scene/controls'
import type { MachineSceneResource } from '@src/lib/kcl/scene/open'
import { sendQueryEntityTypeWithPointFromSceneClick } from '@src/lib/kcl/scene/picking'
import type { PickingArgument } from '@src/lib/kcl/scene/selection'
import { attachSceneKeyboardFocus } from '@src/lib/kcl/scene/selectionAdapter'
import { setSelectionFilter } from '@src/lib/selectionFilterUtils'
import {
  isDefaultPlaneSelection,
  isEnginePrimitiveSelection,
  isEngineRegionSelection,
} from '@src/lib/selections'
import { reportRejection } from '@src/lib/trap'
import type { Selections } from '@src/machines/modelingSharedTypes'

export function observedReferences(ranges: Selections): EntityReference[] {
  return [
    ...ranges.graphSelections.flatMap<EntityReference>(
      ({ entityRef, engineTopologyFallback }) => {
        if (!entityRef) return []
        // Point picks store topology separately. Measure needs the body and
        // primitive index, not the index among edges sharing the same faces.
        if (entityRef.type === 'edge' && engineTopologyFallback) {
          return [
            {
              ...entityRef,
              topology_fallback: {
                parent_id: engineTopologyFallback.parentId,
                primitive_index: engineTopologyFallback.primitiveIndex,
              },
            },
          ]
        }
        return [entityRef]
      }
    ),
    ...ranges.otherSelections.flatMap<EntityReference>((item) =>
      isEngineRegionSelection(item)
        ? [{ type: 'region', region_id: item.id }]
        : isDefaultPlaneSelection(item)
          ? [{ type: 'plane', plane_id: item.id }]
          : []
    ),
  ]
}

/** Hand input to one machine while exposing selection through the existing mode-independent facade. Dialogs borrow picking without changing ordinary machine selection. */
export function bindMachinePicking({
  scene,
  model,
  actor,
  dialogOpen,
  readOnly,
  preview,
  isInputBlocked,
}: {
  scene: MachineSceneResource
  model: Pick<InteractionInputs, 'engineCommandManager'> &
    Pick<SceneControls, 'selectionFilter'> &
    Pick<ModelingResults, 'artifactGraph' | 'ast'>
  actor: Pick<
    ModelingSession,
    | 'selection'
    | 'idle'
    | 'sketching'
    | 'centerOnSelection'
    | 'sketch'
    | 'select'
    | 'togglePlane'
    | 'editSketch'
    | 'choosePlane'
    | 'enterSketch'
  >
  dialogOpen: ReadonlySignal<boolean>
  readOnly: ReadonlySignal<boolean>
  preview?: ReadonlySignal<boolean>
  /** Block picks after the editing owner starts shutting down. */
  isInputBlocked: () => boolean
}) {
  const argument = signal<PickingArgument | undefined>(undefined)
  const clear = () => {
    if (!isInputBlocked())
      actor.select({
        selectionType: 'completeSelection',
        selection: { graphSelections: [], otherSelections: [] },
      })
  }
  const picking = scene.machineInput.handoffPicking({
    enabled: computed(() => !actor.sketching.value && !readOnly.value),
    argument,
    hasPrimitive: computed(() =>
      actor.selection.value.otherSelections.some(isEnginePrimitiveSelection)
    ),
    dialogOpen,
    clear,
    restore: () => {
      if (!isInputBlocked())
        setSelectionFilter(model, [...model.selectionFilter.peek()])
    },
    setFilter: (filter) => {
      if (isInputBlocked()) return new Error('The picking owner closed.')
      setSelectionFilter(model, [...filter])
      return undefined
    },
  })
  const stopFocus = attachSceneKeyboardFocus(
    scene.sceneInfra.renderer.domElement
  )
  const send = (event: SceneInput) => {
    if (isInputBlocked()) return
    if (preview?.peek() && event.type !== 'Set selection') return
    if (
      scene.selection.internalPicking.peek() &&
      [
        'Set selection',
        'Enter sketch',
        'Edit sketch solve',
        'Select sketch solve plane',
      ].includes(event.type)
    )
      return
    switch (event.type) {
      case 'Center camera on selection':
        return actor.centerOnSelection()
      case 'toggle non-visual constraints':
        return actor.sketch.peek()?.send(event)
      case 'Set selection':
        return actor.select(event.data)
      case 'Enter sketch':
        return actor.enterSketch(event.data)
      case 'Select sketch solve plane':
        return actor.choosePlane(event.data)
      case 'Edit sketch solve':
        return actor.editSketch(event.data.artifactId)
      case 'Toggle default plane visibility':
        return actor.togglePlane(event.planeId, event.planeKey)
    }
  }
  const stopSelection = effect(() => {
    const selection = actor.selection.value
    const filter = model.selectionFilter.value
    void scene.selection.model.value
    picking.observe(observedReferences(selection), filter)
  })
  let pointQueryRevision = 0
  let pointQueryCallback:
    | Subscription<'query_entity_type_with_point'>['callback']
    | undefined
  const click = (event: PointerEvent) => {
    if (
      isInputBlocked() ||
      event.button !== 0 ||
      event.defaultPrevented ||
      scene.sceneInfra.camControls.wasDragging ||
      readOnly.peek()
    )
      return
    if (actor.sketching.peek()) return
    pointQueryRevision++
    if (scene.selection.internalPicking.peek()) {
      scene.selection.pick(event, event.shiftKey).catch(reportRejection)
      return
    }
    const revision = pointQueryRevision
    void sendQueryEntityTypeWithPointFromSceneClick(
      event,
      scene.sceneInfra.renderer.domElement,
      scene.machineInput.manager
    )
      .then((result) => {
        // Replies belong to the owner that issued the click. A replacement on
        // the same connection must not consume a retired owner's late result.
        if (
          !result ||
          revision !== pointQueryRevision ||
          isInputBlocked() ||
          scene.selection.internalPicking.peek()
        )
          return
        pointQueryCallback?.({
          type: 'query_entity_type_with_point',
          data: result,
        })
      })
      .catch(reportRejection)
  }
  const sessionId = Symbol('machine sketch')
  const sketch: SelectionSource = {
    items: computed(() => {
      const current = actor.sketch.value
      return current
        ? current.selectedIds.value.map((id) => ({
            kind: 'sketch' as const,
            sessionId,
            sketchId: current.sketchId,
            id,
          }))
        : []
    }),
    canClear: computed(() => !!actor.sketch.value?.selectedIds.value.length),
    selectAll: () => {
      if (!isInputBlocked()) actor.sketch.peek()?.selectAll()
    },
    clear: () => {
      if (!isInputBlocked()) actor.sketch.peek()?.clearSelection()
    },
  }
  const modeling: SelectionSource = {
    items: computed<readonly ActiveSelectionItem[]>(() => {
      const model = scene.selection.model.value
      const references: ActiveSelectionItem[] =
        scene.selection.displayed.value.map((value) => ({
          kind: 'model',
          value,
        }))
      if (!model || scene.selection.internalPicking.value) return references
      // Preserve native primitive identity instead of inventing an incomplete semantic edge/vertex reference.
      return [
        ...references,
        ...actor.selection.value.otherSelections
          .filter(isEnginePrimitiveSelection)
          .map((selection) => ({
            kind: 'engine-primitive' as const,
            model,
            selection,
          })),
      ]
    }),
    canClear: computed(
      () =>
        !!(
          actor.selection.value.graphSelections.length ||
          actor.selection.value.otherSelections.length
        )
    ),
    clear,
  }
  return {
    argument,
    applyCodeSelection: (selection: Selections) => {
      if (isInputBlocked()) {
        return
      }
      pointQueryRevision++
      actor.select({ selectionType: 'completeSelection', selection })
    },
    send,
    sketch,
    modeling,
    subscribeToPointQueries: ({
      callback,
    }: Subscription<'query_entity_type_with_point'>) => {
      pointQueryCallback = callback
      return () => {
        pointQueryCallback = undefined
      }
    },
    attach: () =>
      scene.sceneInfra.renderer.domElement.addEventListener('pointerup', click),
    stopInput: () => {
      stopSelection()
      stopFocus()

      scene.sceneInfra.renderer.domElement.removeEventListener(
        'pointerup',
        click
      )
    },
    release: picking.release,
  }
}

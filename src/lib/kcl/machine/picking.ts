import type { Subscription } from '@src/lib/engineConnection/utils'
import type { EntityReference } from '@kittycad/lib'
import {
  computed,
  effect,
  signal,
  type ReadonlySignal,
} from '@preact/signals-core'
import type { ActorRefFrom, SnapshotFrom } from 'xstate'
import type { KclManager } from '@src/lang/KclManager'
import type { Selections } from '@src/machines/modelingSharedTypes'
import type {
  modelingMachine,
  ModelingMachineEvent,
} from '@src/machines/modelingMachine'
import type { sketchSolveMachine } from '@src/machines/sketchSolve/sketchSolveDiagram'
import type { commandBarMachine } from '@src/machines/commandBarMachine'
import type { MachineSceneResource } from '@src/lib/kcl/scene/open'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import type { PickingArgument } from '@src/lib/kcl/scene/selection'
import type {
  SelectionSource,
  ActiveSelectionItem,
} from '@src/lib/kcl/modeling/selection'
import {
  isEngineRegionSelection,
  isDefaultPlaneSelection,
  isEnginePrimitiveSelection,
} from '@src/lib/selections'
import { isModelingDialogCommand } from '@src/lib/commandUtils'
import { attachSceneKeyboardFocus } from '@src/lib/kcl/scene/selectionAdapter'
import { sendQueryEntityTypeWithPointFromSceneClick } from '@src/lib/kcl/scene/picking'
import { reportRejection } from '@src/lib/trap'

/** Hand input to one machine while exposing selection through the existing mode-independent facade. Dialogs borrow picking without changing ordinary machine selection. */
export function bindMachinePicking({
  scene,
  model,
  actor,
  modelingSnapshot,
  sketchSnapshot,
  commandState,
  readOnly,
  preview,
  wasm,
  isInputBlocked,
}: {
  scene: MachineSceneResource
  model: KclManager
  actor: ActorRefFrom<typeof modelingMachine>
  modelingSnapshot: ReadonlySignal<SnapshotFrom<typeof modelingMachine>>
  sketchSnapshot: ReadonlySignal<
    SnapshotFrom<typeof sketchSolveMachine> | undefined
  >
  commandState: ReadonlySignal<SnapshotFrom<typeof commandBarMachine>>
  readOnly: ReadonlySignal<boolean>
  preview?: ReadonlySignal<boolean>
  wasm: ModuleType
  /** Block picks after the editing owner starts shutting down. */
  isInputBlocked: () => boolean
}) {
  const argument = signal<PickingArgument | undefined>(undefined)
  const clear = () => {
    if (!isInputBlocked())
      actor.send({
        type: 'Set selection',
        data: {
          selectionType: 'completeSelection',
          selection: { graphSelections: [], otherSelections: [] },
        },
      })
  }
  const picking = scene.machineInput.handoffPicking({
    enabled: computed(
      () =>
        !modelingSnapshot.value.matches('sketchSolveMode') && !readOnly.value
    ),
    argument,
    hasPrimitive: computed(() =>
      modelingSnapshot.value.context.selectionRanges.otherSelections.some(
        isEnginePrimitiveSelection
      )
    ),
    dialogOpen: computed(() => {
      const command = commandState.value.context.selectedCommand
      return (
        !commandState.value.matches('Closed') &&
        !!command &&
        command.machineActor === actor &&
        isModelingDialogCommand(command)
      )
    }),
    clear,
    restore: () => {
      if (!isInputBlocked())
        model.setSelectionFilter(
          [...model.selectionFilter.peek()],
          wasm,
          actor.getSnapshot().context.selectionRanges
        )
    },
    setFilter: (filter) => {
      if (isInputBlocked()) return new Error('The picking owner closed.')
      model.setSelectionFilter([...filter], wasm)
      return undefined
    },
  })
  const stopFocus = attachSceneKeyboardFocus(
    scene.sceneInfra.renderer.domElement
  )
  const send = (event: ModelingMachineEvent) => {
    if (isInputBlocked()) return
    if (
      preview?.peek() &&
      event.type !== 'Set selection' &&
      event.type !== 'Set mouse state'
    )
      return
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
    actor.send(event)
  }
  scene.sceneInfra.setSend(send)
  scene.machineInput.manager.modelingSend = send
  let pointQueryRevision = 0
  const initialField = scene.runtime.implicitField?.peek()
  let lastImplicitToken =
    initialField?.kind === 'ready' ? initialField.token : undefined
  const stopSelection = effect(() => {
    const snapshot = modelingSnapshot.value
    const filter = model.selectionFilter.value
    const selectionModel = scene.selection.model.value
    const field = scene.runtime.implicitField?.value
    if (
      selectionModel &&
      field?.kind === 'ready' &&
      field.token !== lastImplicitToken
    ) {
      lastImplicitToken = field.token
      pointQueryRevision++
      const ranges = snapshot.context.selectionRanges
      if (ranges.graphSelections.length || ranges.otherSelections.length) {
        // A surviving face ID can belong to a differently trimmed shape in this token.
        // A replaced body must not inherit the previous edit's chosen faces or edges.
        clear()
        return
      }
    }
    picking.observe(
      [
        ...snapshot.context.selectionRanges.graphSelections.flatMap((item) =>
          item.entityRef ? [item.entityRef] : []
        ),
        ...snapshot.context.selectionRanges.otherSelections.flatMap<EntityReference>(
          (item) =>
            isEngineRegionSelection(item)
              ? [{ type: 'region', region_id: item.id }]
              : isDefaultPlaneSelection(item)
                ? [{ type: 'plane', plane_id: item.id }]
                : []
        ),
      ],
      filter
    )
  })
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
    if (scene.selection.internalPicking.peek()) {
      scene.selection.pick(event, event.shiftKey).catch(reportRejection)
      return
    }
    const current = actor.getSnapshot()
    if (current.matches('sketchSolveMode')) return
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
    items: computed(() =>
      (sketchSnapshot.value?.context.selectedIds ?? []).map((id) => ({
        kind: 'sketch' as const,
        sessionId,
        sketchId: sketchSnapshot.value!.context.sketchId,
        id,
      }))
    ),
    canClear: computed(
      () => !!sketchSnapshot.value?.context.selectedIds.length
    ),
    clear: () => {
      if (!isInputBlocked())
        actor.getSnapshot().children.sketchSolveMachine?.send({
          type: 'update selected ids',
          data: { selectedIds: [], replaceExistingSelection: true },
        })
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
        ...modelingSnapshot.value.context.selectionRanges.otherSelections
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
          modelingSnapshot.value.context.selectionRanges.graphSelections
            .length ||
          modelingSnapshot.value.context.selectionRanges.otherSelections.length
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
      actor.send({
        type: 'Set selection',
        data: { selectionType: 'completeSelection', selection },
      })
    },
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
      if (scene.sceneInfra.modelingSend === send)
        scene.sceneInfra.setSend(() => {})
      if (scene.machineInput.manager.modelingSend === send)
        scene.machineInput.manager.modelingSend = () => {}
      scene.sceneInfra.renderer.domElement.removeEventListener(
        'pointerup',
        click
      )
    },
    release: picking.release,
  }
}

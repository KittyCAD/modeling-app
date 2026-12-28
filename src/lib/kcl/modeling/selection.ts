import type { EnginePrimitiveSelection } from '@src/machines/modelingSharedTypes'
import { computed, type ReadonlySignal } from '@preact/signals-core'
import type { SceneSelection } from '@src/lib/kcl/scene/selection'
import type { SketchSolveSelectionId } from '@src/machines/sketchSolve/sketchSolveSelection'

/** References retain their domain and owner; generic consumers need no interaction-mode dispatch. */
export type ActiveSelectionItem =
  | { kind: 'model'; value: SceneSelection }
  | {
      kind: 'engine-primitive'
      model: SceneSelection['model']
      selection: EnginePrimitiveSelection
    }
  | {
      kind: 'sketch'
      sessionId: symbol
      sketchId: number
      id: SketchSolveSelectionId
    }

/** Interactions expose the same read/clear capability without moving state out of its owner. */
export interface SelectionSource {
  readonly items: ReadonlySignal<readonly ActiveSelectionItem[]>
  readonly canClear: ReadonlySignal<boolean>
  selectAll?: () => void
  clear: () => void
}

/** Forward selection to the current interaction context without copying its state.
 * Before an owner is ready and after it closes, there is no selection to clear.
 */
export function createActiveSelection(
  getSource: () => SelectionSource | undefined
): SelectionSource {
  const source = computed(getSource)
  return {
    items: computed(() => source.value?.items.value ?? []),
    canClear: computed(() => source.value?.canClear.value ?? false),
    selectAll: () => source.peek()?.selectAll?.(),
    clear: () => {
      const current = source.peek()
      if (current?.canClear.peek()) current.clear()
    },
  }
}

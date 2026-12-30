import type { SelectionClickIntent } from '@src/lib/selectionClickBindings'
import type {
  SetSelections,
  PlaneVisibilityMap,
} from '@src/machines/modelingSharedTypes'
import type { SketchOptions } from '@src/lib/kcl/modeling/controller'
import type { ModelingSession } from '@src/lib/kcl/modeling/sessionController'

// Only pointer input crosses the scene's picking guard. Dialogs and previews
// can temporarily claim these clicks without blocking unrelated commands.
export type SceneInput =
  | { type: 'Center camera on selection' }
  | { type: 'toggle non-visual constraints' }
  | { type: 'Set selection'; data: SetSelections; click?: SelectionClickIntent }
  | { type: 'Enter sketch'; data?: SketchOptions }
  | { type: 'Select sketch solve plane'; data: string }
  | { type: 'Edit sketch solve'; data: { artifactId: string } }
  | {
      type: 'Toggle default plane visibility'
      planeId: string
      planeKey: keyof PlaneVisibilityMap
    }

export interface ModelingController
  extends Pick<
    ModelingSession,
    | 'selection'
    | 'idle'
    | 'sketching'
    | 'sketch'
    | 'activeTool'
    | 'cancel'
    | 'enterSketch'
    | 'editSketch'
    | 'exitSketch'
    | 'select'
    | 'centerOnSelection'
    | 'runCommand'
  > {
  input: (pick: SceneInput) => void
}
export interface ControllerTarget {
  readonly controller?: ModelingController
}

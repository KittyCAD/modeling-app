import type { SourceRange } from '@src/lang/wasm'
import type { ReadonlySignal } from '@preact/signals-core'
import type {
  PlaneVisibilityMap,
  Selections,
  SetSelections,
} from '@src/machines/modelingSharedTypes'

/** Row callbacks read the current pick mode even between a command and the next render. */
export interface FeatureTreeActions {
  selection: ReadonlySignal<Selections>
  select: (data: SetSelections) => void
  hide: (objects?: Selections) => void
  deleteOperation: (range: SourceRange) => Promise<Error | undefined>
  deleteObjects: (objects: Selections) => void
  pickingPlane: ReadonlySignal<boolean>
  pickPlane: (id: string) => void
  startSketch: (id: string) => void
  editSketch: (artifactId: string) => void
  visibility: ReadonlySignal<PlaneVisibilityMap>
  togglePlane: (id: string, key: keyof PlaneVisibilityMap) => void
}

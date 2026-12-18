import {
  createInteractionViews,
  type ModelingInteractionViewDefinition,
} from '@src/lib/kcl/modeling/interactionViews'
import type { SelectionSource } from '@src/lib/kcl/modeling/selection'
import {
  batch,
  computed,
  signal,
  type ReadonlySignal,
} from '@preact/signals-core'
import type { ModelingViewContext } from '@src/lib/kcl/registry/contract'
import type { PlaneVisibilityMap } from '@src/machines/modelingSharedTypes'
import type { SelectionReferenceHost } from '@src/hooks/useSelectionReferences'
import type { Selections } from '@src/machines/modelingSharedTypes'
import { isErr } from '@src/lib/trap'

/** The current Modeling or Sketch context supplies selection and contributed views.
 * Its controller remains owned by the behavior. Leaving a context does not dispose that owner.
 */
export interface ModelingInteractionSession {
  id: string
  /** False while acquiring a target or closing, before an interaction surface is usable. */
  viewActive?: ReadonlySignal<boolean>
  selection: SelectionSource
  selectionReferences?: {
    host: SelectionReferenceHost
    selections: ReadonlySignal<Selections>
    setSelections: (selections: Selections) => void
  }
  defaultPlanes: ReadonlySignal<PlaneVisibilityMap>
  /** A temporary context can return to Modeling; the default context has no exit action. */
  exit?: () => Promise<void>
}
/** Extensions can read interaction state and request exit without publishing or disposing its owner. */
export interface ModelingInteractionAccess {
  active: ReadonlySignal<Omit<ModelingInteractionSession, 'exit'> | undefined>
  views: ReadonlySignal<
    ReturnType<typeof createInteractionViews>['views']['value']
  >
  busy: ReadonlySignal<boolean>
  error: ReadonlySignal<Error | undefined>
  exit: () => Promise<void>
}
/** Observe machine-owned interactions and retain their contributed views across React mounts. */
export function createModelingInteractions(
  getContext: () => ModelingViewContext,
  viewDefinitions: ReadonlySignal<readonly ModelingInteractionViewDefinition[]>
) {
  const active = signal<ModelingInteractionSession | undefined>(undefined)
  const pendingInteraction = signal(false)
  const leaving = signal<ModelingInteractionSession | undefined>(undefined)
  const busy = computed(
    () =>
      pendingInteraction.value ||
      (!!active.value && leaving.value === active.value)
  )
  const error = signal<Error | undefined>(undefined)
  const presentation = createInteractionViews(
    getContext,
    active,
    viewDefinitions,
    (failure) => {
      error.value = failure
    }
  )
  let disposed = false
  let exitPromise: Promise<void> | undefined
  const exit = () => {
    const session = active.peek()
    if (disposed || !session?.exit) return Promise.resolve()
    if (leaving.peek() === session && exitPromise) return exitPromise
    // Keep the current context until its controller publishes the destination.
    // A late exit must neither act on a replacement context nor clear its busy state.
    const work = Promise.resolve()
      .then(() => {
        if (!disposed && active.peek() === session) return session.exit?.()
      })
      .then(() => undefined)
      .catch((cause) => {
        if (!disposed && active.peek() === session)
          error.value = isErr(cause)
            ? cause
            : new Error('Unable to leave interaction', { cause })
        return Promise.reject(cause)
      })
      .finally(() => {
        if (leaving.peek() === session) leaving.value = undefined
      })
    exitPromise = work
    leaving.value = session
    return work
  }
  return {
    active,
    observe: (
      session: ModelingInteractionSession | undefined,
      pending = false
    ) => {
      if (disposed) return
      batch(() => {
        active.value = session
        pendingInteraction.value = pending
      })
    },
    views: presentation.views,
    busy,
    error,
    reportError: (failure: Error) => {
      error.value = failure
    },
    exit,
    dispose: () => {
      disposed = true
      presentation.dispose()
      batch(() => {
        active.value = undefined
        pendingInteraction.value = false
      })
    },
  }
}

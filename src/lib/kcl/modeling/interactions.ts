import {
  createInteractionViews,
  type ModelingInteractionViewDefinition,
} from '@src/lib/kcl/modeling/interactionViews'
import type { SelectionSource } from '@src/lib/kcl/modeling/selection'
import { signal, type ReadonlySignal } from '@preact/signals-core'
import type { ModelingViewContext } from '@src/lib/kcl/registry/contract'
import type { PlaneVisibilityMap } from '@src/machines/modelingSharedTypes'
import { isErr, reportRejection } from '@src/lib/trap'

/** The machine publishes its current interaction so selection and view contributions can follow it. */
export interface ModelingInteractionSession {
  id: string
  /** False while acquiring a target or closing, before an interaction surface is usable. */
  viewActive?: ReadonlySignal<boolean>
  selection?: ReadonlySignal<SelectionSource | undefined>
  defaultPlanes: ReadonlySignal<PlaneVisibilityMap>
  dispose: () => Promise<void>
}
/** Extensions can read interaction state and request entry/exit without publishing or disposing its owner. */
export interface ModelingInteractionAccess {
  active: ReadonlySignal<
    Omit<ModelingInteractionSession, 'dispose'> | undefined
  >
  views: ReadonlySignal<
    ReturnType<typeof createInteractionViews>['views']['value']
  >
  busy: ReadonlySignal<boolean>
  error: ReadonlySignal<Error | undefined>
  enter: (id: string) => Promise<void>
  close: () => Promise<void>
}
/** Observe machine-owned interactions and retain their contributed views across React mounts. */
export function createModelingInteractions(
  getContext: () => ModelingViewContext,
  viewDefinitions: ReadonlySignal<readonly ModelingInteractionViewDefinition[]>,
  enterOwned: (id: string) => Promise<void>
) {
  const active = signal<ModelingInteractionSession | undefined>(undefined)
  const busy = signal(false)
  const error = signal<Error | undefined>(undefined)
  const presentation = createInteractionViews(
    getContext,
    active,
    viewDefinitions,
    (failure) => {
      error.value = failure
    }
  )
  let generation = 0
  let disposed = false
  let closing = Promise.resolve()
  const close = () => {
    const ticket = ++generation
    const session = active.peek()
    active.value = undefined
    busy.value = !!session
    const work = closing
      .then(() => session?.dispose())
      .then(() => undefined)
      .catch((cause) => {
        if (ticket === generation)
          error.value = isErr(cause)
            ? cause
            : new Error('Unable to leave interaction', { cause })
        return Promise.reject(cause)
      })
      .finally(() => {
        if (ticket === generation) busy.value = false
      })
    closing = work.catch(() => undefined)
    return work
  }
  return {
    active,
    observe: (
      session: ModelingInteractionSession | undefined,
      pending = false
    ) => {
      if (disposed) return
      active.value = session
      busy.value = pending
    },
    views: presentation.views,
    busy,
    error,
    reportError: (failure: Error) => {
      error.value = failure
    },
    close,
    enter: async (id: string) => {
      if (!disposed) await enterOwned(id)
    },
    dispose: () => {
      disposed = true
      presentation.dispose()
      void close().catch(reportRejection)
    },
  }
}

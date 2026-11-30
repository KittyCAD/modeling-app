import {
  computed,
  effect,
  signal,
  type ReadonlySignal,
} from '@preact/signals-core'
import type { ComponentType } from 'react'
import type { Editor } from '@src/lib/editors/registry/contract'
import type { SelectionSource } from '@src/lib/kcl/modeling/selection'
import type { createModelingInteractions } from '@src/lib/kcl/modeling/interactions'
import type { KclSceneResource } from '@src/lib/kcl/scene/open'
import type { SettingsRegistryService } from '@src/registry/contracts/settings'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import type { PlaneVisibilityMap } from '@src/machines/modelingSharedTypes'
import { isErr, reportRejection } from '@src/lib/trap'

/** Resources lent to one behavior implementation; the view retains their lifetime. */
export interface ModelingBehaviorContext {
  editor: Editor
  sourceRunning: ReadonlySignal<boolean>
  scene: ReadonlySignal<KclSceneResource | undefined>
  settings: SettingsRegistryService
  wasm: Promise<ModuleType>
  render: () => Promise<void>
  interactions: Pick<
    ReturnType<typeof createModelingInteractions>,
    'observe' | 'reportError'
  >
}

/** A behavior supplies its controls and input policy without exposing its controller. */
export interface ModelingBehaviorPresentation {
  Component: ComponentType
  pickingEnabled: ReadonlySignal<boolean>
  defaultPlanes: ReadonlySignal<PlaneVisibilityMap>
  attachCommands: (viewport: HTMLElement) => () => void
}

/** The view owns this lease. Extensions consume its selection and presentation projections. */
export interface ModelingBehavior {
  selection: ReadonlySignal<SelectionSource | undefined>
  presentation: ReadonlySignal<ModelingBehaviorPresentation | undefined>
  error: ReadonlySignal<Error | undefined>
  enter: (id: string) => Promise<void>
  closeDialog: () => void
  dispose: () => Promise<void>
}

export interface ModelingBehaviorFactory {
  create: (context: ModelingBehaviorContext) => Promise<ModelingBehavior>
}

/** Replace the selected implementation serially, including acquisitions that finish after withdrawal. */
export function createModelingBehavior(
  getContext: () => ModelingBehaviorContext,
  providers: ReadonlySignal<ModelingBehaviorFactory | undefined>
) {
  const active = signal<ModelingBehavior | undefined>(undefined)
  const error = signal<Error | undefined>(undefined)
  let current: ModelingBehavior | undefined
  let generation = 0
  let disposed = false
  let work = Promise.resolve()
  let closing: Promise<void> | undefined
  const release = async () => {
    const previous = current
    current = undefined
    await previous?.dispose()
  }
  const stop = effect(() => {
    const provider = providers.value
    const ticket = ++generation
    active.value = undefined
    error.value = undefined
    work = work
      .then(async () => {
        await release()
        if (disposed || ticket !== generation || !provider) return
        const next = await provider.create(getContext())
        current = next
        if (disposed || ticket !== generation) await release()
        else active.value = next
      })
      .catch((cause) => {
        if (!disposed && ticket === generation)
          error.value = isErr(cause)
            ? cause
            : new Error('Unable to open Modeling behavior', { cause })
        else reportRejection(cause)
      })
  })
  return {
    selection: computed(() => active.value?.selection.value),
    presentation: computed(() => active.value?.presentation.value),
    error: computed(() => error.value ?? active.value?.error.value),
    enter: async (id: string) => {
      await work
      if (!disposed) await active.peek()?.enter(id)
    },
    closeDialog: () => active.peek()?.closeDialog(),
    dispose: () => {
      if (closing) return closing
      disposed = true
      generation++
      stop()
      active.value = undefined
      closing = work.then(release)
      return closing
    },
  }
}
export type ModelingBehaviorHost = ReturnType<typeof createModelingBehavior>

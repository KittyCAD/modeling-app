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
  // Withdraw selection and controls immediately when the provider changes,
  // before the old behavior's asynchronous cleanup has finished.
  const publishedBehavior = signal<ModelingBehavior | undefined>(undefined)
  const error = signal<Error | undefined>(undefined)
  // An acquired behavior needs disposal even if its provider was withdrawn
  // before `create` finished and its controls were never published. `release`
  // takes this reference while `replacementQueue` waits for its cleanup.
  let ownedBehavior: ModelingBehavior | undefined
  // Provider replacement and shutdown invalidate pending acquisitions. Compare
  // the captured `requestedRevision` after `create` resolves before publishing.
  let providerRevision = 0
  let shutdownStarted = false
  let replacementQueue = Promise.resolve()
  let closing: Promise<void> | undefined
  const release = async () => {
    const previous = ownedBehavior
    ownedBehavior = undefined
    await previous?.dispose()
  }
  const stop = effect(() => {
    const provider = providers.value
    const requestedRevision = ++providerRevision
    publishedBehavior.value = undefined
    error.value = undefined
    replacementQueue = replacementQueue
      .then(async () => {
        await release()
        if (
          shutdownStarted ||
          requestedRevision !== providerRevision ||
          !provider
        )
          return
        const next = await provider.create(getContext())
        ownedBehavior = next
        if (shutdownStarted || requestedRevision !== providerRevision)
          await release()
        else publishedBehavior.value = next
      })
      .catch((cause) => {
        if (!shutdownStarted && requestedRevision === providerRevision)
          error.value = isErr(cause)
            ? cause
            : new Error('Unable to open Modeling behavior', { cause })
        else reportRejection(cause)
      })
  })
  return {
    selection: computed(() => publishedBehavior.value?.selection.value),
    presentation: computed(() => publishedBehavior.value?.presentation.value),
    error: computed(() => error.value ?? publishedBehavior.value?.error.value),
    closeDialog: () => publishedBehavior.peek()?.closeDialog(),
    dispose: () => {
      if (closing) return closing
      shutdownStarted = true
      providerRevision++
      stop()
      publishedBehavior.value = undefined
      closing = replacementQueue.then(release)
      return closing
    },
  }
}
export type ModelingBehaviorHost = ReturnType<typeof createModelingBehavior>

import type { ZookeeperModel } from '@src/lib/zookeeper/components/ProjectZookeeperContext'
import type { ModelingNamedViews } from '@src/lib/kcl/namedViews/modelingSession'
import { computed, signal, type ReadonlySignal } from '@preact/signals-core'
import type { ModelExportTarget } from '@src/lib/kcl/modeling/modelExportActions'
import type { ComponentType } from 'react'
import type { EditorView } from '@codemirror/view'
import type { SourceRange } from '@rust/kcl-lib/bindings/SourceRange'
import type { ModelingFeatureTreeExecution } from '@src/lib/featureTree/modelingExecution'
import type { FileOperationsRegistryService } from '@src/registry/contracts/fileOperations'
import type {
  Editor,
  EditorAreaGroup,
} from '@src/lib/editors/registry/contract'
import type { createModelingInteractions } from '@src/lib/kcl/modeling/interactions'
import type { KclSceneResource } from '@src/lib/kcl/scene/open'
import type { SettingsRegistryService } from '@src/registry/contracts/settings'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import { isErr, reportRejection } from '@src/lib/trap'

/** A selected location is meaningful only for the execution that supplied its text. */
export interface ModelingSourceLocation {
  path?: string
  range: SourceRange
  source: string
  isCurrent: () => boolean
  apply?: (view: EditorView) => void
}

/** Resources lent to one behavior implementation; the view retains their lifetime. */
export interface ModelingBehaviorContext {
  preview?: ReadonlySignal<boolean>
  editor: Editor
  view: EditorAreaGroup
  sourceRunning: ReadonlySignal<boolean>
  scene: ReadonlySignal<KclSceneResource | undefined>
  isSceneParked?: () => boolean
  settings: SettingsRegistryService
  wasm: Promise<ModuleType>
  render: () => Promise<void>
  revealSource?: (location: ModelingSourceLocation) => Promise<void>
  featureTreeFiles?: FileOperationsRegistryService
  openModeling?: () => void
  interactions: Pick<
    ReturnType<typeof createModelingInteractions>,
    'observe' | 'reportError'
  >
}

/** A behavior supplies its controls and input policy without exposing its controller. */
export interface ModelingBehaviorPresentation {
  Component: ComponentType
  NamedViews?: ComponentType<{ views: ModelingNamedViews }>
  Debug?: ComponentType
  zookeeperModel?: ZookeeperModel
  pickingEnabled: ReadonlySignal<boolean>
  modelExportActions?: ModelExportTarget
  selectionActions?: ReadonlySignal<ModelingSelectionActions>
  FeatureTree?: ComponentType<{ execution: ModelingFeatureTreeExecution }>
  attachCommands: (viewport: HTMLElement) => () => void
  offerCommandsInPalette?: () => () => void
}

export interface ModelingSelectionActions {
  revealSource?: () => Promise<void>
  startSketch?: () => void
}

/** The view owns this lease. Extensions consume its presentation; selection comes from the current interaction context. */
export interface ModelingBehavior {
  presentation: ReadonlySignal<ModelingBehaviorPresentation | undefined>
  error: ReadonlySignal<Error | undefined>
  closeDialog: () => void
  dispose: () => Promise<void>
}

/** Application composition selects the implementation; each view captures one factory for its lifetime. */
export interface ModelingBehaviorFactory {
  create: (context: ModelingBehaviorContext) => Promise<ModelingBehavior>
}

/** Start one behavior for this view, disposing any setup result that arrives after the view closes. */
export function createModelingBehavior(
  context: ModelingBehaviorContext,
  provider: ModelingBehaviorFactory
) {
  const publishedBehavior = signal<ModelingBehavior | undefined>(undefined)
  const setupError = signal<Error | undefined>(undefined)
  let shutdownStarted = false
  let disposal: Promise<void> | undefined
  const creation = Promise.resolve()
    .then(() => (shutdownStarted ? undefined : provider.create(context)))
    .catch((cause) => {
      if (shutdownStarted) reportRejection(cause)
      else
        setupError.value = isErr(cause)
          ? cause
          : new Error('Unable to open Modeling behavior', { cause })
      return undefined
    })
  // Keep the setup result in `creation` for disposal even if it never becomes
  // visible. Scene reconnection and model refresh belong to the chosen behavior.
  void creation
    .then((behavior) => {
      if (!shutdownStarted) publishedBehavior.value = behavior
    })
    .catch(reportRejection)
  return {
    presentation: computed(() => publishedBehavior.value?.presentation.value),
    error: computed(
      () => setupError.value ?? publishedBehavior.value?.error.value
    ),
    closeDialog: () => publishedBehavior.peek()?.closeDialog(),
    dispose: () => {
      if (disposal) return disposal
      shutdownStarted = true
      // Setup can finish after closure. Store the promise before clearing controls
      // so subscribers that call `dispose` during that update share the same cleanup.
      disposal = creation.then(async (behavior) => {
        await behavior?.dispose()
      })
      publishedBehavior.value = undefined
      return disposal
    },
  }
}
export type ModelingBehaviorHost = ReturnType<typeof createModelingBehavior>

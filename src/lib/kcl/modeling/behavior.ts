import type { SceneSelection } from '@src/lib/kcl/scene/selection'
import type { SketchCatalog } from '@src/lib/kcl/sketch/workflow'
import type { AreaTools } from '@src/lib/editors/tools/tools'
import type { SourceRange } from '@src/lang/wasm'
import type { ModelingDocument } from '@src/lib/kcl/modeling/document'
import type { ModelingNamedViews } from '@src/lib/kcl/namedViews/modelingSession'
import { computed, signal, type ReadonlySignal } from '@preact/signals-core'
import type { ModelExportTarget } from '@src/lib/kcl/modeling/modelExportActions'
import type { ComponentType } from 'react'
import type { ModelingSourceLocation } from '@src/lib/kcl/modeling/revealSource'
import type {
  Editor,
  EditorAreaGroup,
} from '@src/lib/editors/registry/contract'
import type { ModelingFeatureTreeProps } from '@src/lib/kcl/featureTree/editorView'
import type { createModelingInteractions } from '@src/lib/kcl/modeling/interactions'
import type { KclSceneResource } from '@src/lib/kcl/scene/open'
import type { SettingsRegistryService } from '@src/registry/contracts/settings'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import { isErr, reportRejection } from '@src/lib/trap'

/** Resources lent to one behavior implementation; the view retains their lifetime. */
export interface ModelingBehaviorContext {
  preview?: ReadonlySignal<boolean>
  sketchTools?: SketchCatalog
  tools: AreaTools
  previewTools?: ReadonlySignal<boolean>
  editor: Editor
  view: EditorAreaGroup
  sourceRunning: ReadonlySignal<boolean>
  scene: ReadonlySignal<KclSceneResource | undefined>
  isSceneParked?: () => boolean
  settings: SettingsRegistryService
  wasm: Promise<ModuleType>
  render: () => Promise<void>
  revealSource?: (location: ModelingSourceLocation) => Promise<void>
  interactions: Pick<
    ReturnType<typeof createModelingInteractions>,
    'observe' | 'reportError'
  >
}

/** A behavior supplies its controls and input policy without exposing its controller. */
export interface ModelingBehaviorPresentation {
  importFile?: (projectRelativePath: string) => void
  selectEntities?: (items: readonly SceneSelection[]) => void
  selectSource?: (ranges: readonly SourceRange[]) => void
  Component: ComponentType
  Bodies?: ComponentType
  NamedViews?: ComponentType<{
    views: ModelingNamedViews
    showModeling: () => boolean
  }>
  Debug?: ComponentType
  pickingEnabled: ReadonlySignal<boolean>
  modelExportActions?: ModelExportTarget
  offerCommandsInPalette?: () => () => void
  selectionActions?: ReadonlySignal<ModelingSelectionActions>
  activateCommands?: () => void
  FeatureTree?: ComponentType<ModelingFeatureTreeProps>
  attachCommands: (viewport: HTMLElement) => () => void
}

export interface ModelingSelectionActions {
  revealSource?: () => Promise<void>
  startSketch?: () => void
}

/** The view owns this lease. Extensions consume its presentation; selection comes from the current interaction context. */
export interface ModelingBehavior {
  document?: ReadonlySignal<ModelingDocument | undefined>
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
    document: computed(() => publishedBehavior.value?.document?.value),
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

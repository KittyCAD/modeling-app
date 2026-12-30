import type { ReadonlySignal } from '@preact/signals-core'
import type { SketchTool } from '@src/lib/kcl/sketch/workflow'
import type { AreaTools } from '@src/lib/editors/tools/tools'
import type { Node } from '@rust/kcl-lib/bindings/Node'
import type { ExecState, Program } from '@src/lang/wasm'
import type { CameraShortcutHints } from '@src/lib/cameraViewCommands'
import type { EditorAreaGroup } from '@src/lib/editors/registry/contract'
import type { Executor } from '@src/lib/executors/registry/contract'
import type { createLiveEditorGeometry } from '@src/lib/kcl/execution/editorGeometry'
import type { KclGeometryService } from '@src/lib/kcl/execution/inspectGeometry'
import type {
  ModelingBehaviorFactory,
  ModelingBehaviorHost,
} from '@src/lib/kcl/modeling/behavior'
import type { AttachCameraViewport } from '@src/lib/kcl/modeling/cameraCommands'
import type {
  createModelingInteractions,
  ModelingInteractionAccess,
} from '@src/lib/kcl/modeling/interactions'
import type { ModelingInteractionViewDefinition } from '@src/lib/kcl/modeling/interactionViews'
import type { SelectionSource } from '@src/lib/kcl/modeling/selection'
import type { KclSession } from '@src/lib/kcl/modeling/session'
import type { KclViewExecution } from '@src/lib/kcl/modeling/viewExecution'
import type { KclSceneResource } from '@src/lib/kcl/scene/open'
import type { KclSettingsAnnotation } from '@src/lib/settings/settingsTypes'
import type { StatusBarItemType } from '@src/lib/statusBar/statusBarTypes'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import type { FileOperationsRegistryService } from '@src/registry/contracts/fileOperations'
import type { SettingsRegistryService } from '@src/registry/contracts/settings'
import type { createMeasurementToolService } from '@src/registry/extensions/engineScene/measurementToolService'
import type { createPhysicalAnalysisService } from '@src/registry/extensions/engineScene/physicalAnalysis/physicalAnalysisService'
import { inputs, observe, observeService } from '@src/registry/inputs'
import { contract, Facet, service } from 'plankton'
import type { ComponentType } from 'react'

export type LiveEditorGeometry = ReturnType<typeof createLiveEditorGeometry>
export const { kclGeometryService, editorGeometryService } = contract({
  editorGeometryService: service<LiveEditorGeometry>('kcl.editor-geometry'),
  kclGeometryService: service<KclGeometryService>('kcl.geometry'),
})

/** Execution results and progress that view contributions can observe.
 * Signals remain owned by the runtime; executing, publishing, and disposing
 * the native model are not part of this interface.
 */
export interface ModelingRuntimeState {
  readonly state: ReadonlySignal<ExecState>
  readonly ast: ReadonlySignal<Node<Program> | null>
  readonly fileSettings: ReadonlySignal<KclSettingsAnnotation>
  readonly executionRevision: ReadonlySignal<number>
  readonly executionElapsedMs: ReadonlySignal<number | null>
  readonly executing: ReadonlySignal<boolean>
  readonly failed: ReadonlySignal<boolean>
}

/** Contributions can query the displayed model; native ownership and machine inputs stay with the view. */
export type ModelingSceneAccess = Pick<
  KclSceneResource,
  'element' | 'presentation' | 'captureScreenshot' | 'commands' | 'isConnected'
> & {
  runtime: ModelingRuntimeState
  selection: Pick<
    KclSceneResource['selection'],
    | 'model'
    | 'displayed'
    | 'filter'
    | 'pickingEnabled'
    | 'dialogOpen'
    | 'error'
    | 'clear'
    | 'setFilter'
  >
  preferences: Pick<
    KclSceneResource['preferences'],
    'appearance' | 'defaultUnit'
  >
}

/** Contributions receive their owning view explicitly; focus never changes their target. */
export interface ModelingViewContext {
  /** This view can inspect geometry while Zookeeper still edits the shared document. */
  preview?: ReadonlySignal<boolean>
  tools: AreaTools
  readonly importFile?: (projectRelativePath: string) => void
  settings: SettingsRegistryService
  behaviorError: ReadonlySignal<Error | undefined>
  selection: SelectionSource
  interactions: ModelingInteractionAccess

  executor: Pick<Executor, 'editor' | 'output'>
  session: {
    state: ReadonlySignal<KclSession['state']['value']>
    resource: ReadonlySignal<ModelingSceneAccess | undefined>
  }
  viewExecution: Pick<KclViewExecution, 'state'>
  render: () => Promise<void>
  cameraShortcuts: ReadonlySignal<CameraShortcutHints>
  attachCameraViewport: AttachCameraViewport
  wasm: Promise<ModuleType>
  fileOperations: FileOperationsRegistryService
  measurement: ReturnType<typeof createMeasurementToolService>
  physicalAnalysis: ReturnType<typeof createPhysicalAnalysisService>
  statusItems: ReadonlySignal<readonly ModelingStatusItem[]>
  readonly document?: ModelingBehaviorHost['document']
}
/** The view factory retains acquisition and disposal; presentation receives projections. */
export interface ModelingViewRuntime extends ModelingViewContext {
  executor: Executor
  session: KclSession
  attachScene: (container: HTMLElement, lifetime?: AbortSignal) => () => void
  viewExecution: KclViewExecution
  interactions: ReturnType<typeof createModelingInteractions>
  behavior: Pick<ModelingBehaviorHost, 'presentation' | 'error'>
}
export type ModelingStatusItem = {
  id: string
  side: 'start' | 'end'
  /** Standalone views use side. Workspace controls default to the same side of the project bar. */
  workspace?: 'hidden' | { location: 'area' | 'project'; side: 'start' | 'end' }
  order: number
} & (
  | {
      Component: ComponentType<{
        context: ModelingViewContext
        projectBar?: boolean
      }>
    }
  | {
      textItem: (
        context: ModelingViewContext
      ) => Extract<StatusBarItemType, { element: 'text' }> | null
    }
)
export const modelingViewContract = contract({
  sketchToolsFacet: new Facet<SketchTool, readonly SketchTool[]>(
    'kcl.sketch.tools',
    (tools) => tools
  ),
  modelingViewContextsService: service<
    ReadonlySignal<ReadonlyMap<EditorAreaGroup, ModelingViewContext>>
  >('modeling-view.contexts'),
  modelingBehaviorService: service<ModelingBehaviorFactory>(
    'modeling-view.behavior'
  ),
  modelingInteractionViewsFacet: new Facet<
    ModelingInteractionViewDefinition,
    readonly ModelingInteractionViewDefinition[]
  >('modeling-view.interaction-views', (values) => values),
  modelingStatusItemsFacet: new Facet<
    ModelingStatusItem,
    readonly ModelingStatusItem[]
  >('modeling-view.status-items', (values) => values),
})
export const {
  sketchToolsFacet,
  modelingViewContextsService,
  modelingStatusItemsFacet,
  modelingInteractionViewsFacet,
  modelingBehaviorService,
} = modelingViewContract

export const observations = inputs({
  sketchTools: observe(sketchToolsFacet),
  modelingBehaviorService: observeService(modelingBehaviorService),
  modelingInteractionViewsFacet: observe(modelingInteractionViewsFacet),
  modelingStatusItemsFacet: observe(modelingStatusItemsFacet),
})

/** A command can only borrow the document of its originating view. */
export function modelingDocumentForView(
  contexts:
    | ReadonlySignal<ReadonlyMap<EditorAreaGroup, ModelingViewContext>>
    | undefined,
  view: EditorAreaGroup | undefined
) {
  const document = view && contexts?.value.get(view)?.document?.value
  return document && !document.signal.aborted ? document : undefined
}

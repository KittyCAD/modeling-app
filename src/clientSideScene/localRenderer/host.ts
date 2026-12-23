import type { EntityType } from '@kittycad/lib'
import type { ReadonlySignal, Signal } from '@preact/signals-core'
import type { PackedFieldScene } from '@src/clientSideScene/localRenderer/implicit/field'
import type { SceneInfra } from '@src/clientSideScene/sceneInfra'
import type { ArtifactGraph, ExecState } from '@src/lang/wasm'
import type { ConnectionManager } from '@src/lib/engineConnection/connectionManager'
import type { ImplicitSelectionResult } from '@src/lib/engineConnection/implicitTransport'
import type RustContext from '@src/lib/rustContext'
import type { SettingsActorType } from '@src/machines/settingsMachine'

export type FirstFrameTiming = {
  mode: 'implicit' | 'brep'
  started: number
  partialMs?: number
  elapsedMs?: number
  /** Presented mesh refinements, timed from the same execution start. */
  meshRefinements?: ReadonlyArray<{ detail: number; elapsedMs: number }>
  /** Time from execution start to editable native handoff. Null while replaying. */
  nativeHandoffMs?: number | null
}

/** Only the execution owner may publish a field to the local presentation. */
export type ImplicitFieldView =
  | { kind: 'pending' }
  | { kind: 'failed' }
  | { kind: 'ready'; token: string; field: PackedFieldScene | null }

export type BackgroundNativePreview =
  | {
      readonly kind: 'visual'
      readonly glb: Uint8Array
      readonly state: ExecState
      readonly isCurrent: () => boolean
    }
  | {
      readonly kind: 'editable'
      readonly promote: () => Promise<boolean>
    }

/** Execution and interaction inputs consumed by the local presentation, independent of editor ownership. */
export interface LocalRendererHost {
  filePath?: () => string | undefined
  onDiagnosticsChanged?: (listener: () => void) => () => void
  readonly executionEvents: Pick<
    EventTarget,
    'addEventListener' | 'removeEventListener'
  >
  /** The scene runtime advances this at run start or when a borrowed model completes. */
  readonly executionRevision?: ReadonlySignal<number>
  readonly executing: ReadonlySignal<boolean>
  /** Published together with the artifact graph, after execution finishes. */
  readonly sceneGeneration: ReadonlySignal<number | null>
  readonly firstFrame?: Signal<FirstFrameTiming | null>
  /** Active progressive mesh pass, cleared after the frame is presented. */
  readonly meshPass?: Signal<number | null>
  /** Null uses the ordinary native presentation. A ready null field is empty. */
  readonly implicitField?: ReadonlySignal<ImplicitFieldView | null>
  readonly loadBackgroundNativePreview?: (
    token: string,
    signal: AbortSignal
  ) => Promise<BackgroundNativePreview | undefined>
  /** One prefetched GLB produced by this host's own native connection. */
  initialNativeModel?: {
    readonly bytes: Uint8Array
    readonly settle: (result: true | Error) => void
  }
  readonly loadImplicitSelection?: (
    token: string
  ) => Promise<ImplicitSelectionResult | null>
  readonly onImplicitSelectionChanged?: (token: string | null) => void
  /** Current execution result; null when no model is available for this source. */
  currentSceneGeneration: () => number | null
  readonly selectionFilter: ReadonlySignal<EntityType[]>
  readonly commands: Pick<
    ConnectionManager,
    | 'sendSceneCommand'
    | 'setLocalSelectionCommandHandler'
    | 'pendingCommands'
    | 'sendCommand'
    | 'executionBatchPreview'
    | 'endExecutionPreview'
    | 'executionIsStale'
    | 'connection'
  >
  readonly sceneInfra: SceneInfra
  readonly settingsActor: SettingsActorType
  artifacts: () => ArtifactGraph
  /** Object visibility in the program's default view, by engine ID; true means hidden. */
  defaultView: () => Record<string, boolean>
  defaultPlanes: () => RustContext['defaultPlanes']
  hasErrors: () => boolean
  exportModel: (
    format: Parameters<RustContext['export']>[0]
  ) => ReturnType<RustContext['export']>
  /** Return true once per scene to frame its first loaded model; renderer remounts share this decision. Omit for the legacy mount-owned camera. */
  claimInitialCameraFrame?: () => boolean
  /** Automatic fitting can move the camera after KCL has published its views. */
  readonly framingCamera?: Signal<boolean>
  captureThumbnail?: (canvas?: HTMLCanvasElement) => void
}

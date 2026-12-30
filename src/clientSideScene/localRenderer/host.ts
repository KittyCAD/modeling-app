import type { EntityType } from '@kittycad/lib'
import type { ReadonlySignal, Signal } from '@preact/signals-core'
import type { SceneInfra } from '@src/clientSideScene/sceneInfra'
import type { ArtifactGraph } from '@src/lang/wasm'
import type { ConnectionManager } from '@src/lib/engineConnection/connectionManager'
import type RustContext from '@src/lib/rustContext'
import type { SettingsActorType } from '@src/machines/settingsMachine'

export interface LocalViewRenderer {
  setViewVisibility(visibility: Record<string, boolean>): Promise<void>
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
  /** Only the local KCL runtime can include geometry hidden by the program. */
  hasNamedViews?: () => boolean
  /** Resolve the tab's selection against the current execution before the first draw. */
  activeViewVisibility?: () => Record<string, boolean> | undefined
  /** Camera fitting can use the visible geometry once the renderer publishes it here. */
  readonly viewRenderer?: Signal<LocalViewRenderer | undefined>
  defaultPlanes: () => RustContext['defaultPlanes']
  hasErrors: () => boolean
  exportModel: (
    format: Parameters<RustContext['export']>[0],
    options?: { includeNamedViewGeometry: boolean }
  ) => ReturnType<RustContext['export']>
  /** Return true once per scene to frame its first loaded model; renderer remounts share this decision. Omit for the legacy mount-owned camera. */
  claimInitialCameraFrame?: () => boolean
  /** Automatic fitting can move the camera after KCL has published its views. */
  readonly framingCamera?: Signal<boolean>
  captureThumbnail?: (canvas?: HTMLCanvasElement) => void
}

export const localModelFormat: Parameters<LocalRendererHost['exportModel']>[0] =
  {
    type: 'gltf',
    storage: 'binary',
    presentation: 'compact',
    tessellation: { mode: 'visual' },
    // UUIDs link the exported geometry to the artifact graph.
    extras: ['geometry_uuids', 'sketches', 'regions'],
  }

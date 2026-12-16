import type { BufferGeometry, Group, Color } from 'three'
import type { EntityType } from '@kittycad/lib'
import type { ReadonlySignal } from '@preact/signals-core'
import type { SceneInfra } from '@src/clientSideScene/sceneInfra'
import type { ArtifactGraph } from '@src/lang/wasm'
import type { ConnectionManager } from '@src/lib/engineConnection/connectionManager'
import type RustContext from '@src/lib/rustContext'
import type { SettingsActorType } from '@src/machines/settingsMachine'

/** Execution and interaction inputs consumed by the local presentation, independent of editor ownership. */
export interface LocalRendererHost {
  readonly executionEvents: Pick<
    EventTarget,
    'addEventListener' | 'removeEventListener'
  >
  readonly executing: ReadonlySignal<boolean>
  /** Published together with the artifact graph, after execution finishes. */
  readonly sceneGeneration: ReadonlySignal<number | null>
  /** Current execution result; null when no model is available for this source. */
  currentSceneGeneration: () => number | null
  readonly selectionFilter: ReadonlySignal<EntityType[]>
  readonly commands: Pick<
    ConnectionManager,
    'sendSceneCommand' | 'setLocalSelectionCommandHandler' | 'pendingCommands'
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
  captureThumbnail?: (canvas?: HTMLCanvasElement) => void
}

/** Imported faces already have identity and triangulation. No execution,
 * artifact graph, remote topology lookup or GLB export is needed. */
export interface ImportedModel {
  faces: { id: string; body: number; geometry: BufferGeometry; color: Color }[]
  edges: number[]
}
export interface ImportedRendererHost
  extends Pick<
    LocalRendererHost,
    'commands' | 'settingsActor' | 'selectionFilter' | 'executing'
  > {
  sceneInfra: Pick<
    SceneInfra,
    'baseUnitChange' | 'baseUnitMultiplier' | 'camControls' | 'localRenderer'
  >
  imported: {
    build: () => ImportedModel
    selection: ReadonlySignal<string[]>
    overlay: Group
    revision: ReadonlySignal<number>
  }
}
export type RendererHost = LocalRendererHost | ImportedRendererHost

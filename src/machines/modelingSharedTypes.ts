import type { DeletionModel } from '@src/lang/modifyAst/deleteSelection'
import type { SceneInput } from '@src/lib/kcl/scene/controls'
import type { ReadClickBindings } from '@src/registry/contracts/keymap'
import type { SketchCatalog } from '@src/lib/kcl/sketch/workflow'
import type {
  EntityReference as SdkEntityReference,
  EntityType,
  Point2d,
  RegionGetResolvableIntersectionInfo,
} from '@kittycad/lib'
import type { CameraProjectionType } from '@rust/kcl-lib/bindings/CameraProjectionType'
import type { ControllerTarget } from '@src/lib/kcl/modeling/interaction'
import type { SketchModel } from '@src/lib/kcl/modeling/sketchLifecycle'
import type { CodemodInteraction } from '@src/lang/modifyAst/modelingCodemod'
import type { SelectionFieldScene } from '@src/hooks/useSelectionLifecycle'
import type { ModelingResults } from '@src/lib/kcl/execution/results'
import type { InteractionInputs } from '@src/lib/kcl/modeling/inputs'
import type { ModelingSource } from '@src/lib/kcl/modeling/source'
import type { Artifact, ArtifactId, CodeRef } from '@src/lang/std/artifactGraph'
import type { PathToNode } from '@src/lang/wasm'
import type { MachineManager } from '@src/lib/MachineManager'
import type { DefaultPlaneStr } from '@src/lib/planes'
import type { LegacyProjectMetadata } from '@src/lib/project'
import type RustContext from '@src/lib/rustContext'
import type { Setting } from '@src/lib/settings/Setting'
import type { BaseUnit } from '@src/lib/settings/settingsTypes'
import type { ModuleType } from '@src/lib/wasm_lib_wrapper'
import type { ConnectionManager } from '@src/lib/engineConnection/connectionManager'

export type Axis = 'y-axis' | 'x-axis' | 'z-axis'

export type EntityReference = SdkEntityReference

export type DefaultPlaneSelection = {
  name: DefaultPlaneStr
  id: string
}

export type EnginePrimitiveSelection = {
  type: 'enginePrimitive'
  entityId: string
  parentEntityId?: string
  primitiveIndex: number
  primitiveType: EntityType
}

type EngineRegionSelectionBase = {
  type: 'engineRegion'
  id: string
  sketchId: ArtifactId
}

export type EngineRegionSelection =
  | (EngineRegionSelectionBase & {
      point: Point2d
      resolvableIntersectionInfo?: never
    })
  | (EngineRegionSelectionBase & {
      point?: never
      resolvableIntersectionInfo: RegionGetResolvableIntersectionInfo
    })

export type NonCodeSelection =
  | Axis
  | DefaultPlaneSelection
  | EnginePrimitiveSelection
  | EngineRegionSelection

/**
 * Shape of edgeRef when parsed from op args. KCL uses camelCase (sideFaces, endFaces);
 * op args may also contain snake_case from API. Use when reading so TS enforces
 * valid keys (not faces/disambiguators).
 */
export type EdgeRefFromOpArgs = {
  side_faces?: unknown
  sideFaces?: unknown
  end_faces?: unknown
  endFaces?: unknown
  index?: unknown
}

/** Engine-provided primitive topology used when an entity cannot be referenced through tagged artifact lineage. */
export type EngineTopologyFallback = {
  parentId: string
  primitiveIndex: number
}

export interface Selection {
  entityRef?: EntityReference
  artifact?: Artifact
  codeRef?: CodeRef
  /** Body and primitive index for when the entity reference cannot be used in KCL. */
  engineTopologyFallback?: EngineTopologyFallback
  engineEntityId?: ArtifactId
  patternIndex?: number
}

export type Selections = {
  otherSelections: Array<NonCodeSelection>
  graphSelections: Array<Selection>
}

export type SetSelections =
  | {
      selectionType: 'singleCodeCursor'
      selection: Selection
      scrollIntoView?: boolean
    }
  | {
      selectionType: 'axisSelection'
      selection: Axis
    }
  | {
      selectionType: 'defaultPlaneSelection'
      selection: DefaultPlaneSelection
    }
  | {
      selectionType: 'enginePrimitiveSelection'
      selection: EnginePrimitiveSelection
    }
  | {
      selectionType: 'engineRegionSelection'
      selection: EngineRegionSelection
    }
  | {
      selectionType: 'completeSelection'
      selection: Selections
      scrollIntoView?: boolean
      updatedSketchEntryNodePath?: PathToNode
      updatedSketchNodePaths?: PathToNode[]
      updatedPlaneNodePath?: PathToNode
    }
  | {
      selectionType: 'mirrorCodeMirrorSelections'
      selection: Selections
    }

export interface EdgeCutInfo {
  type: 'edgeCut'
  tagName: string
  subType: 'base' | 'opposite' | 'adjacent' | 'previousAdjacent'
}

export interface CapInfo {
  type: 'cap'
  subType: 'start' | 'end'
}

export type ExtrudeFacePlane = {
  type: 'extrudeFace'
  position: [number, number, number]
  sketchPathToNode: PathToNode
  extrudePathToNode: PathToNode
  faceInfo:
    | {
        type: 'wall'
      }
    | {
        type: 'primitiveFace'
      }
    | CapInfo
    | EdgeCutInfo
  faceId: string
  zAxis: [number, number, number]
  yAxis: [number, number, number]
}

export type DefaultPlane = {
  type: 'defaultPlane'
  plane: DefaultPlaneStr
  planeId: string
  zAxis: [number, number, number]
  yAxis: [number, number, number]
}

export type OffsetPlane = {
  type: 'offsetPlane'
  position: [number, number, number]
  planeId: string
  pathToNode: PathToNode
  zAxis: [number, number, number]
  yAxis: [number, number, number]
  negated: boolean
}

export interface Store {
  videoElement?: HTMLVideoElement
  cameraProjection?: Setting<CameraProjectionType>
  defaultUnit?: Setting<BaseUnit>
}

/** Input into the Modeling machine consists of its external dependencies */
export type ModelingMachineInput = {
  selectionKeymap?: ReadClickBindings
  sketchTools?: SketchCatalog
  /** The machine can outlive the scene while it finishes native sketch cleanup. */
  isSceneCurrent?: () => boolean
  rebuildAfterSketch?: () => Promise<void>
  geometry: CodemodInteraction & DeletionModel & Pick<SceneInput, 'isShiftDown'>
  sketchModel: SketchModel
  fields: SelectionFieldScene &
    ControllerTarget &
    Pick<SceneInput, 'sceneInfra'> &
    Pick<
      InteractionInputs,
      'commandBar' | 'rustContext' | 'wasmInstancePromise'
    > &
    Pick<
      ModelingResults,
      | 'code'
      | 'operationsByModule'
      | 'artifactGraph'
      | 'codeSignal'
      | 'astSignal'
      | 'variablesSignal'
    >
  results: Pick<
    ModelingResults,
    | 'path'
    | 'currentFileName'
    | 'hasErrors'
    | 'ast'
    | 'artifactGraph'
    | 'fileSettings'
    | 'variables'
    | 'kclProgramVersionSignal'
    | 'hasEditsSinceLastExecutionSignal'
    | 'isExecutingSignal'
  >
  selectionEditor: ControllerTarget &
    Pick<SceneInput, 'isShiftDown'> &
    Pick<ModelingResults, 'artifactGraph' | 'code' | 'ast' | 'astSignal'> & {
      source: Pick<
        ModelingSource,
        | 'dispatch'
        | 'editorView'
        | 'revealCodeSelection'
        | 'createEditorSelection'
        | 'highlightRange'
        | 'setHighlightRange'
      >
    }
  engineCommandManager: ConnectionManager
  rustContext: RustContext
  machineManager: MachineManager
  wasmInstance: ModuleType
  isCommandOpen?: () => boolean
  fileName?: string
  projectRef?: { current: LegacyProjectMetadata | undefined }
  canExportSolidWorks?: () => boolean
  store?: Store
}
export type PlaneVisibilityMap = {
  xy: boolean
  xz: boolean
  yz: boolean
}

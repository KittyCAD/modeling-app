import {
  runInteraction,
  type SketchWorkflow,
} from '@src/lib/kcl/sketch/interaction'
import type { ApiConstraint } from '@rust/kcl-lib/bindings/FrontendApi'
import type { ConstraintToolName } from '@src/machines/sketchSolve/tools/constraintToolModel'
import type {
  SelectionCoordinates,
  SketchSolveSelectionId,
} from '@src/machines/sketchSolve/sketchSolveSelection'
import type { ApiObject } from '@rust/kcl-lib/bindings/FrontendApi'
import type { SnapTarget } from '@src/machines/sketchSolve/snapping'
import type { Command } from '@src/lib/commandTypes'
import type { ApiSegment } from '@rust/kcl-lib/bindings/FrontendApi'
import type {
  SceneGraphDelta,
  SourceDelta,
} from '@rust/kcl-lib/bindings/FrontendApi'
import type { SceneInfra } from '@src/clientSideScene/sceneInfra'
import type RustContext from '@src/lib/rustContext'
import type { KclSettingsAnnotation } from '@src/lib/settings/settingsTypes'
import type {
  DraftEntities,
  DraftLineConstraintPlan,
} from '@src/machines/sketchSolve/tools/draftLineConstraint'
import type { BaseToolEvent } from '@src/machines/sketchSolve/tools/sharedToolTypes'
import type { ReadonlySignal } from '@preact/signals-core'

export type SketchInput =
  | BaseToolEvent
  | { type: 'confirmed' }
  | { type: 'stroke'; points: [number, number][] }
  | { type: 'pointer moved'; data: [number, number] }
  | { type: 'picked point'; id: number; sceneGraphDelta: SceneGraphDelta }
  | { type: 'finish line chain' }
  | { type: 'start next draft line'; data: [number, number] }
  | {
      type: 'constrain draft segment'
      data: { plan: DraftLineConstraintPlan; draftEntities: DraftEntities }
    }

export interface SketchEdit {
  kclSource: SourceDelta
  sceneGraphDelta: SceneGraphDelta
  suppressExecOutcomeIssues?: boolean
  checkpointId?: number | null
}

/** The scene lends these capabilities only while the sketch is active. */
export interface SketchSelection {
  initialSelectionIds: SketchSolveSelectionId[]
  initialSelectionCoordinates: SelectionCoordinates
  initialObjects: ApiObject[]
  keepSelection: boolean
  read: () => {
    selectedIds: SketchSolveSelectionId[]
    objects: ApiObject[]
    sketchId: number
  }
  update: (change: {
    selectedIds?: SketchSolveSelectionId[]
    duringAreaSelectIds?: number[]
    replaceExistingSelection?: boolean
    selectionCoordinates?: SelectionCoordinates
  }) => void
  hover: (id: SketchSolveSelectionId | null) => void
}

/**
 * The view provides these operations for the lifetime of a tool. A tool can
 * publish a preview or commit an edit without knowing who handles its events.
 */
export interface SketchHost {
  readonly selection?: SketchSelection
  readonly sceneInfra: SceneInfra
  readonly rustContext: RustContext
  readonly sketchId: number
  readonly fileSettings: KclSettingsAnnotation
  publish: (edit: SketchEdit, commit: boolean) => void
  draft: (entities: DraftEntities) => void
  clearDraft: () => void
  deleteDraft: () => void | Promise<void>
  report: (reason: unknown) => void
}

export type PickStage =
  | {
      kind: 'interaction'
      listen: (
        confirm: () => void,
        signal: AbortSignal
      ) => () => void | Promise<void>
    }
  | {
      kind: 'stroke'
      minPixels: number
      color: number
      width: number
      onPreview: () => void
    }
  | {
      kind: 'existingPoint'
      accepts: (id: number, sceneGraphDelta: SceneGraphDelta) => boolean
    }
  | { kind: 'move'; exclude?: readonly number[] }
  | { kind: 'point'; exclude?: readonly number[]; queueEndpoint?: boolean }
  | {
      kind: 'preview'
      exclude: readonly number[]
      retainSnapWithin?: number
      acceptsSnap?: (target: SnapTarget) => boolean
      move: (point: [number, number]) => Promise<SketchEdit | undefined>
      remove?: () => void
    }
  | { kind: 'endpoint'; id: number }
  | { kind: 'continue' }

/** Each invocation runs the contributed program in a fresh sketch session. */
export interface SketchTool {
  id:
    | 'pointTool'
    | 'trimTool'
    | 'dimensionTool'
    | ConstraintToolName
    | 'splineTool'
    | 'lineTool'
    | 'centerArcTool'
    | 'tangentialArcTool'
    | 'threePointArcTool'
    | 'circleTool'
    | 'centerRectTool'
    | 'angledRectTool'
    | 'cornerRectTool'
    | `sketch.${string}`
  command: {
    id: string
    displayName: string
    description: string
    icon?: Command['icon']
    experimental?: boolean
    action?: 'Dimension'
  }
  pickConstraint?: (kind: ApiConstraint['type']) => boolean
  pickSegment?: ApiSegment['type']
  run: SketchWorkflow
}
export type SketchCatalog = ReadonlySignal<readonly SketchTool[]>

export type Listen = (
  stage: PickStage,
  send: (event: SketchInput) => void,
  signal: AbortSignal
) => () => void | Promise<void>

/** Only one pick owns the scene. A native operation must finish before another pick. */
export function startSketchTool(
  tool: SketchTool,
  host: SketchHost,
  listen: Listen,
  done: () => void
) {
  return runInteraction(tool.run, host, listen, done)
}

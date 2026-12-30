import * as Effect from 'effect/Effect'
import {
  sketchCapabilities,
  nativeEdit,
  drafting,
} from '@src/lib/kcl/sketch/interaction'
import type { Coords2d } from '@src/lang/util'
import { TOOLBAR_COMMAND_IDS } from '@src/registry/extensions/commands/toolbarCommandIds'
import type { SketchTool } from '@src/lib/kcl/sketch/workflow'
import {
  MIN_DRAFT_GEOMETRY_DELTA_MM,
  hasCrossedDraftGeometryThreshold,
} from '@src/machines/sketchSolve/tools/draftGeometryPolicy'
import {
  type RectOriginMode,
  createDraftRectangle,
  updateDraftRectangleAligned,
  updateDraftRectangleAngled,
  getAngledRectangleWidth,
  getSeededAngledRectangleThirdPoint,
} from '@src/lib/kcl/sketch/rectUtils'
function canCommitAlignedRectangle(
  mode: RectOriginMode,
  origin: Coords2d,
  point: Coords2d
): boolean {
  const width = Math.abs(point[0] - origin[0]) * (mode === 'center' ? 2 : 1)
  const height = Math.abs(point[1] - origin[1]) * (mode === 'center' ? 2 : 1)
  return (
    width >= MIN_DRAFT_GEOMETRY_DELTA_MM &&
    height >= MIN_DRAFT_GEOMETRY_DELTA_MM
  )
}

function canPreviewAngledRectangleThirdPoint(
  origin: Coords2d,
  secondPoint: Coords2d,
  thirdPoint: Coords2d
): boolean {
  return (
    Math.abs(
      getAngledRectangleWidth({
        p1: origin,
        p2: secondPoint,
        p3: thirdPoint,
      })
    ) >= MIN_DRAFT_GEOMETRY_DELTA_MM
  )
}

function rectangle(
  mode: RectOriginMode,
  command: SketchTool['command']
): SketchTool {
  return {
    id: `${mode}RectTool`,
    command,
    run: drawRectangle(mode),
  }
}

export const rectangles = [
  rectangle('corner', {
    id: TOOLBAR_COMMAND_IDS.sketchSolve.cornerRectangle,
    displayName: 'Corner Rectangle',
    description: 'Start drawing a rectangle.',
    icon: 'rectangle',
  }),
  rectangle('center', {
    id: TOOLBAR_COMMAND_IDS.sketchSolve.centerRectangle,
    displayName: 'Center Rectangle',
    description: 'Start drawing a rectangle from its center.',
    icon: 'rectangleCenter',
  }),
  rectangle('angled', {
    id: TOOLBAR_COMMAND_IDS.sketchSolve.angledRectangle,
    displayName: 'Angled Rectangle',
    description: 'Draw a rotated rectangle with three clicks.',
    icon: 'rectangleAngled',
  }),
]

function drawRectangle(mode: RectOriginMode) {
  return Effect.gen(function* () {
    const session = yield* sketchCapabilities(...drafting)
    const { rustContext, fileSettings, sketchId } = session
    const shared = { rustContext, fileSettings, sketchId }
    while (true) {
      const first = yield* session.pick({ kind: 'point' })
      if (first.type !== 'add point') return
      const origin = first.data
      const result = yield* nativeEdit(() =>
        createDraftRectangle({
          ...shared,
          mode,
          origin,
          snapTarget: first.snapTarget,
        }).catch((error: unknown) => ({ error }))
      )
      session.signal.throwIfAborted()
      if ('error' in result) {
        session.report(result.error)
        continue
      }
      const { draft } = result
      session.draft({
        segmentIds: draft.segmentIds,
        constraintIds: draft.constraintIds,
      })
      let second: Coords2d | undefined
      function update(point: Coords2d, createCheckpoint: boolean) {
        const input = { ...shared, draft, createCheckpoint }
        return mode === 'angled'
          ? updateDraftRectangleAngled({
              ...input,
              p1: origin,
              p2: second ?? point,
              p3: second
                ? point
                : getSeededAngledRectangleThirdPoint(origin, point),
            })
          : updateDraftRectangleAligned({
              ...input,
              mode,
              startPoint: origin,
              currentPoint: point,
            })
      }
      function valid(point: Coords2d) {
        return second
          ? canPreviewAngledRectangleThirdPoint(origin, second, point)
          : hasCrossedDraftGeometryThreshold(origin, point)
      }
      while (true) {
        const next = yield* session.pick({
          kind: 'preview',
          exclude: draft.segmentIds,
          async move(point) {
            if (!valid(point)) return
            const edit = await update(point, false)
            return {
              ...edit,
              suppressExecOutcomeIssues:
                mode !== 'angled' &&
                !canCommitAlignedRectangle(mode, origin, point),
            }
          },
        })
        if (next.type !== 'add point') {
          yield* session.discardDraft
          if (next.type === 'escape') break
          return
        }
        if (mode === 'angled') {
          if (!valid(next.data)) continue
          if (!second) {
            second = next.data
            continue
          }
        } else if (!canCommitAlignedRectangle(mode, origin, next.data)) continue
        const result = yield* Effect.either(
          nativeEdit(() => update(next.data, true))
        )
        if (result._tag === 'Left') {
          session.report(result.left)
          continue
        }
        session.publish(result.right, true)
        session.clearDraft()
        break
      }
    }
  })
}
